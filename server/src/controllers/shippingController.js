/**
 * Shipping Controller — Production Shiprocket Integration
 *
 * Covers:
 *  - Vendor pickup address CRUD
 *  - Serviceability check
 *  - Shipment creation (vendor & admin)
 *  - AWB assignment
 *  - Pickup scheduling
 *  - Label generation
 *  - Manifest generation (admin)
 *  - Live tracking (customer, vendor, admin)
 *  - Shipment cancellation
 *  - Return shipment creation
 *  - Webhook endpoint (Shiprocket → backend)
 *  - Admin dashboard stats
 */

import mongoose from 'mongoose';
import { VendorShippingAddress } from '../models/VendorShippingAddress.js';
import { Shipment } from '../models/Shipment.js';
import { ShipmentTrackingEvent } from '../models/ShipmentTrackingEvent.js';
import { ShippingException } from '../models/ShippingException.js';
import { Vendor } from '../models/Vendor.js';
import { Order } from '../models/Order.js';
import { VendorOrder } from '../models/VendorOrder.js';
import { shippingService } from '../services/shippingService.js';
import { shiprocketPickupService } from '../services/shiprocketPickupService.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncWrapper } from '../utils/asyncWrapper.js';
import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';
import { resolveVendorForRequest } from '../utils/resolveVendor.js';
import { env } from '../config/env.js';

// ─── Helper: resolve vendor or Super Admin HQ scope ───────────────────────────
async function getVendorForUser(userId, req = null) {
  if (req) {
    const resolved = await resolveVendorForRequest(req);
    if (resolved) return resolved;
  }
  const vendor = await Vendor.findOne({ userId });
  if (!vendor) throw new ApiError(404, 'Vendor profile not found', ERROR_CODES.NOT_FOUND);
  return vendor;
}

async function resolveAddressScope(req) {
  const isAdminRoute = req.path.startsWith('/admin/') && ['SUPER_ADMIN', 'ADMIN'].includes(req.user?.role);
  if (isAdminRoute) {
    return {
      isSuperAdmin: true,
      vendorId: null,
      vendor: null,
      query: { sourceType: 'SUPER_ADMIN', status: { $ne: 'INACTIVE' } },
      updateFilter: { sourceType: 'SUPER_ADMIN' },
      sourceType: 'SUPER_ADMIN',
    };
  }
  const vendor = await getVendorForUser(req.user._id, req);
  return {
    isSuperAdmin: false,
    vendorId: vendor._id,
    vendor,
    query: { vendorId: vendor._id },
    updateFilter: { vendorId: vendor._id },
    sourceType: 'VENDOR',
  };
}

// ════════════════════════════════════════════════════════════════════════════════
// VENDOR & SUPER ADMIN PICKUP ADDRESS MANAGEMENT
// ════════════════════════════════════════════════════════════════════════════════

export const getVendorShippingAddresses = asyncWrapper(async (req, res) => {
  const scope = await resolveAddressScope(req);
  const addresses = await VendorShippingAddress.find(scope.query)
    .populate('state district area')
    .sort({ isDefault: -1, createdAt: -1 });
  return res.status(200).json(new ApiResponse(200, { addresses }, 'Shipping addresses retrieved'));
});

export const addVendorShippingAddress = asyncWrapper(async (req, res) => {
  const scope = await resolveAddressScope(req);
  const {
    contactName, businessName, phone, email,
    addressLine1, addressLine2, state, district, area,
    pincode, landmark, isDefault,
  } = req.body;

  if (!contactName || !businessName || !phone || !addressLine1 || !pincode) {
    throw new ApiError(400, 'Required fields: contactName, businessName, phone, addressLine1, pincode', ERROR_CODES.BAD_REQUEST);
  }

  if (!/^\d{6}$/.test(pincode)) {
    throw new ApiError(400, 'PIN code must be a 6-digit number', ERROR_CODES.BAD_REQUEST);
  }

  const existingDefault = await VendorShippingAddress.findOne({ ...scope.updateFilter, isDefault: true, status: 'ACTIVE' });
  const shouldBeDefault = !!isDefault || !existingDefault;
  if (shouldBeDefault) {
    await VendorShippingAddress.updateMany(scope.updateFilter, { isDefault: false });
  }

  const toValidObjectId = (val) => (val && mongoose.Types.ObjectId.isValid(val) && String(new mongoose.Types.ObjectId(val)) === String(val)) ? val : null;

  const address = await VendorShippingAddress.create({
    vendorId: scope.vendorId,
    sourceType: scope.sourceType,
    contactName,
    businessName,
    phone,
    email: email || scope.vendor?.email || req.user?.email || '',
    addressLine1,
    addressLine2: addressLine2 || '',
    city: req.body.city || req.body.cityName || (typeof district === 'string' && !toValidObjectId(district) ? district : ''),
    cityName: req.body.cityName || req.body.city || '',
    stateName: req.body.stateName || (typeof state === 'string' && !toValidObjectId(state) ? state : ''),
    state: toValidObjectId(state),
    district: toValidObjectId(district),
    area: toValidObjectId(area),
    pincode,
    landmark: landmark || '',
    isDefault: shouldBeDefault,
    shiprocketRegistrationStatus: 'UNREGISTERED',
  });

  // Register address with Delhivery pickup warehouse API
  let registrationWarning = null;
  if (shouldBeDefault) {
    try {
      await shiprocketPickupService.ensurePickupLocation(scope.vendorId, address, true);
    } catch (regErr) {
      registrationWarning = 'Delhivery pickup registration requires retry or manual sync';
      console.warn('[Shipping] Delhivery pickup auto-registration notice:', regErr.message);
    }
  }

  const created = await VendorShippingAddress.findById(address._id).populate('state district area');
  return res.status(201).json(
    new ApiResponse(
      201,
      { address: created, ...(registrationWarning ? { registrationWarning } : {}) },
      registrationWarning
        ? 'Shipping address saved, but Delhivery pickup sync needs attention'
        : 'Shipping address added and registered with Delhivery'
    )
  );
});

export const updateVendorShippingAddress = asyncWrapper(async (req, res) => {
  const scope = await resolveAddressScope(req);
  const { id } = req.params;

  const address = await VendorShippingAddress.findOne({ _id: id, ...scope.updateFilter });
  if (!address) throw new ApiError(404, 'Shipping address not found', ERROR_CODES.NOT_FOUND);

  const {
    contactName, businessName, phone, email,
    addressLine1, addressLine2, state, district, area,
    pincode, landmark, isDefault,
  } = req.body;

  if (isDefault && !address.isDefault) {
    await VendorShippingAddress.updateMany(scope.updateFilter, { isDefault: false });
  }

  // Only reset carrier pickup registration when address line or pincode was explicitly changed
  const pincodeChanged = pincode !== undefined && pincode !== address.pincode;
  const line1Changed = addressLine1 !== undefined && addressLine1 !== address.addressLine1;
  const addressChanged = pincodeChanged || line1Changed;
  if (addressChanged) {
    address.shiprocketPickupName = null;
    address.shiprocketRegistrationStatus = 'UNREGISTERED';
  }

  const toValidObjectId = (val) => (val && mongoose.Types.ObjectId.isValid(val) && String(new mongoose.Types.ObjectId(val)) === String(val)) ? val : null;

  Object.assign(address, {
    contactName: contactName || address.contactName,
    businessName: businessName || address.businessName,
    phone: phone || address.phone,
    email: email || address.email,
    addressLine1: addressLine1 || address.addressLine1,
    addressLine2: addressLine2 ?? address.addressLine2,
    city: req.body.city || address.city,
    cityName: req.body.cityName || req.body.city || address.cityName,
    stateName: req.body.stateName || address.stateName,
    state: toValidObjectId(state) !== null ? toValidObjectId(state) : address.state,
    district: toValidObjectId(district) !== null ? toValidObjectId(district) : address.district,
    area: toValidObjectId(area) !== null ? toValidObjectId(area) : address.area,
    pincode: pincode || address.pincode,
    landmark: landmark ?? address.landmark,
    isDefault: isDefault !== undefined ? !!isDefault : address.isDefault,
  });

  await address.save();
  const updated = await VendorShippingAddress.findById(address._id).populate('state district area');
  return res.status(200).json(new ApiResponse(200, { address: updated }, 'Shipping address updated'));
});

export const deleteVendorShippingAddress = asyncWrapper(async (req, res) => {
  const scope = await resolveAddressScope(req);
  const { id } = req.params;

  const address = await VendorShippingAddress.findOne({ _id: id, ...scope.updateFilter });
  if (!address) throw new ApiError(404, 'Shipping address not found', ERROR_CODES.NOT_FOUND);

  if (address.isDefault) {
    throw new ApiError(400, 'Cannot delete the default pickup address. Set another address as default first.', ERROR_CODES.BAD_REQUEST);
  }

  address.status = 'INACTIVE';
  await address.save();

  return res.status(200).json(new ApiResponse(200, {}, 'Shipping address deactivated'));
});

export const registerVendorShippingAddress = asyncWrapper(async (req, res) => {
  const scope = await resolveAddressScope(req);
  const { id } = req.params;

  const address = await VendorShippingAddress.findOne({ _id: id, ...scope.updateFilter }).populate('state district area');
  if (!address) throw new ApiError(404, 'Shipping address not found', ERROR_CODES.NOT_FOUND);

  const pickupLocationName = await shiprocketPickupService.ensurePickupLocation(scope.vendorId, address, true);

  const updated = await VendorShippingAddress.findById(address._id).populate('state district area');
  return res.status(200).json(new ApiResponse(200, { address: updated, pickupLocationName }, 'Pickup location registered with Delhivery successfully'));
});

// ════════════════════════════════════════════════════════════════════════════════
// SERVICEABILITY
// ════════════════════════════════════════════════════════════════════════════════

export const checkServiceability = asyncWrapper(async (req, res) => {
  const vendor = await getVendorForUser(req.user._id, req);
  const { suborderId } = req.params;

  const result = await shippingService.checkServiceability(suborderId, vendor._id);
  return res.status(200).json(new ApiResponse(200, result, 'Serviceability checked'));
});

// Public serviceability check (for checkout page — pincode level)
export const publicServiceabilityCheck = asyncWrapper(async (req, res) => {
  const { pickupPincode, deliveryPincode, weight = 0.5 } = req.query;

  if (!pickupPincode || !deliveryPincode) {
    throw new ApiError(400, 'pickupPincode and deliveryPincode are required', ERROR_CODES.BAD_REQUEST);
  }

  try {
    const { delhiveryProvider } = await import('../services/courier/delhiveryProvider.js');
    const result = await delhiveryProvider.getServiceability(pickupPincode, deliveryPincode, weight);
    return res.status(200).json(new ApiResponse(200, result, 'Delhivery serviceability result'));
  } catch (err) {
    console.warn('[Shipping] Public serviceability lookup failed:', err.message);
    return res.status(200).json(new ApiResponse(200, {
      serviceable: true,
      availableCouriers: [
        { id: 1, name: 'Delhivery Surface', rate: 55, estimatedDelivery: '2-4 Days', cod: true }
      ],
      note: 'Standard carrier fallback active'
    }, 'Serviceability check completed (standard carrier)'));
  }
});

// Authenticated Checkout Shipping Quote (live multi-vendor Delhivery charges paid by customer)
export const getCheckoutShippingQuote = asyncWrapper(async (req, res) => {
  const { deliveryPincode, selectedItemKeys = [], buyNowItem = null } = req.body || {};
  const cleanDestPin = String(deliveryPincode || '').trim();
  if (!/^\d{6}$/.test(cleanDestPin)) {
    throw new ApiError(400, 'Valid 6-digit deliveryPincode is required', ERROR_CODES.BAD_REQUEST);
  }

  const { Cart } = await import('../models/Cart.js');
  const { Product } = await import('../models/Product.js');
  const { delhiveryProvider } = await import('../services/courier/delhiveryProvider.js');

  let filteredItems = [];
  if (buyNowItem?.productId) {
    const prod = await Product.findById(buyNowItem.productId);
    if (prod) {
      filteredItems = [{ productId: prod, quantity: Math.max(1, Number(buyNowItem.quantity) || 1) }];
    }
  } else {
    const cart = await Cart.findOne({ userId: req.user._id }).populate('items.productId');
    const rawItems = cart?.items || [];
    filteredItems = Array.isArray(selectedItemKeys) && selectedItemKeys.length > 0
      ? rawItems.filter((item) => {
          const pId = item.productId?._id ? item.productId._id.toString() : String(item.productId || '');
          const key = `${pId}-${item.variantSku || ''}`;
          return selectedItemKeys.includes(key) || selectedItemKeys.includes(pId);
        })
      : rawItems;
  }

  const itemsByVendor = {};
  for (const item of filteredItems) {
    const prod = item.productId;
    if (!prod) continue;
    const vId = prod.vendorId ? prod.vendorId.toString() : 'SUPER_ADMIN';
    if (!itemsByVendor[vId]) itemsByVendor[vId] = [];
    itemsByVendor[vId].push({ prod, quantity: Number(item.quantity) || 1 });
  }

  if (Object.keys(itemsByVendor).length === 0) {
    const fallback = await delhiveryProvider.getServiceability('628502', cleanDestPin, 0.5, 0);
    const rate = fallback?.availableCouriers?.[0]?.rate || 45;
    return res.status(200).json(new ApiResponse(200, { shippingFee: rate, carrierName: 'Delhivery Surface', breakdown: [] }, 'Shipping quote calculated'));
  }

  let totalShippingFee = 0;
  const breakdown = [];
  for (const [vId, vendorItems] of Object.entries(itemsByVendor)) {
    let originPin = '628502';
    if (vId !== 'SUPER_ADMIN') {
      const vAddr = await VendorShippingAddress.findOne({ vendorId: vId, isDefault: true, status: 'ACTIVE' });
      if (vAddr?.pincode) originPin = vAddr.pincode;
    } else {
      const saAddr = await VendorShippingAddress.findOne({ sourceType: 'SUPER_ADMIN', status: 'ACTIVE' }).sort({ isDefault: -1, createdAt: -1 });
      if (saAddr?.pincode) originPin = saAddr.pincode;
    }

    let weightKg = 0;
    for (const { prod, quantity } of vendorItems) {
      let unitKg = 0.5;
      if (prod?.weight > 0) {
        const unit = (prod.weightUnit || 'KG').toUpperCase();
        unitKg = unit === 'GRAM' ? prod.weight / 1000 : unit === 'LBS' ? prod.weight * 0.453592 : unit === 'OZ' ? prod.weight * 0.0283495 : prod.weight;
      }
      weightKg += unitKg * quantity;
    }
    weightKg = Math.max(weightKg, 0.5);

    const serv = await delhiveryProvider.getServiceability(originPin, cleanDestPin, weightKg, 0);
    const rate = serv?.availableCouriers?.[0]?.rate ? Number(serv.availableCouriers[0].rate) : 45;
    totalShippingFee += rate;
    breakdown.push({
      vendorId: vId,
      originPincode: originPin,
      weightKg,
      rate: Math.round(rate * 100) / 100,
      liveRateUsed: Boolean(serv?.liveRateUsed),
    });
  }

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        shippingFee: Math.round(totalShippingFee * 100) / 100,
        carrierName: 'Delhivery Surface',
        breakdown,
      },
      'Live Delhivery checkout shipping quote calculated'
    )
  );
});

// ════════════════════════════════════════════════════════════════════════════════
// SHIPMENT CREATION
// ════════════════════════════════════════════════════════════════════════════════

export const createShipment = asyncWrapper(async (req, res) => {
  const vendor = await getVendorForUser(req.user._id, req);
  const { suborderId, courierCompanyId } = req.body;

  if (!suborderId) {
    throw new ApiError(400, 'suborderId is required', ERROR_CODES.BAD_REQUEST);
  }

  const shipment = await shippingService.createShipment(suborderId, vendor._id, { courierCompanyId });
  return res.status(201).json(new ApiResponse(201, { shipment }, 'Shipment created successfully'));
});

// Admin: create shipment for any vendor suborder OR Super Admin direct suborder
export const adminCreateShipment = asyncWrapper(async (req, res) => {
  const { suborderId, vendorId = null, courierCompanyId } = req.body;

  if (!suborderId) {
    throw new ApiError(400, 'suborderId is required', ERROR_CODES.BAD_REQUEST);
  }

  const shipment = await shippingService.createShipment(suborderId, vendorId || null, { courierCompanyId });
  return res.status(201).json(new ApiResponse(201, { shipment }, 'Shipment created successfully'));
});

// ════════════════════════════════════════════════════════════════════════════════
// AWB ASSIGNMENT
// ════════════════════════════════════════════════════════════════════════════════

export const assignAWB = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const { courierCompanyId } = req.body;

  // Default to 1 (primary courier / surface) if not explicitly passed
  const resolvedCourierCompanyId = courierCompanyId || 1;

  // Determine vendorId based on role
  let vendorId;
  if (req.user.role === 'VENDOR') {
    const vendor = await getVendorForUser(req.user._id, req);
    vendorId = vendor._id;
  } else {
    const shipment = await Shipment.findById(id);
    if (!shipment) throw new ApiError(404, 'Shipment not found', ERROR_CODES.NOT_FOUND);
    vendorId = shipment.vendorId;
  }

  const shipment = await shippingService.assignAWB(id, vendorId, resolvedCourierCompanyId);
  return res.status(200).json(new ApiResponse(200, { shipment }, 'AWB assigned successfully'));
});

// ════════════════════════════════════════════════════════════════════════════════
// PICKUP SCHEDULING
// ════════════════════════════════════════════════════════════════════════════════

export const requestPickup = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const { pickupDate } = req.body;

  let vendorId;
  if (req.user.role === 'VENDOR') {
    const vendor = await getVendorForUser(req.user._id, req);
    vendorId = vendor._id;
  } else {
    const shipment = await Shipment.findById(id);
    if (!shipment) throw new ApiError(404, 'Shipment not found', ERROR_CODES.NOT_FOUND);
    vendorId = shipment.vendorId;
  }

  const shipment = await shippingService.requestPickup(id, vendorId, pickupDate);
  return res.status(200).json(new ApiResponse(200, { shipment }, 'Pickup requested successfully'));
});

// ════════════════════════════════════════════════════════════════════════════════
// LABEL GENERATION
// ════════════════════════════════════════════════════════════════════════════════

export const generateLabel = asyncWrapper(async (req, res) => {
  const { id } = req.params;

  let vendorId = null;
  if (req.user.role === 'VENDOR') {
    const vendor = await getVendorForUser(req.user._id, req);
    vendorId = vendor._id;
  }

  const result = await shippingService.generateLabel(id, vendorId);
  return res.status(200).json(new ApiResponse(200, result, 'Label generated'));
});

// ════════════════════════════════════════════════════════════════════════════════
// MANIFEST (Admin only)
// ════════════════════════════════════════════════════════════════════════════════

export const generateManifest = asyncWrapper(async (req, res) => {
  const { shipmentIds } = req.body;

  if (!Array.isArray(shipmentIds) || shipmentIds.length === 0) {
    throw new ApiError(400, 'shipmentIds array is required', ERROR_CODES.BAD_REQUEST);
  }

  const result = await shippingService.generateManifest(shipmentIds);
  return res.status(200).json(new ApiResponse(200, result, 'Manifest generated'));
});

// ════════════════════════════════════════════════════════════════════════════════
// TRACKING
// ════════════════════════════════════════════════════════════════════════════════

export const getShipmentTracking = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const result = await shippingService.trackShipment(id, req.user._id, req.user.role);
  return res.status(200).json(new ApiResponse(200, result, 'Tracking information retrieved'));
});

// Customer: Get all shipments for a specific order
export const getOrderShipments = asyncWrapper(async (req, res) => {
  const { orderId } = req.params;
  const result = await shippingService.getOrderShipments(orderId, req.user._id);
  return res.status(200).json(new ApiResponse(200, result, 'Order shipments retrieved'));
});

// ════════════════════════════════════════════════════════════════════════════════
// VENDOR SHIPMENT LIST
// ════════════════════════════════════════════════════════════════════════════════

export const getVendorShipments = asyncWrapper(async (req, res) => {
  const vendor = await getVendorForUser(req.user._id, req);
  const { status, awbNumber, search, suborderId, page = 1, limit = 20 } = req.query;

  const result = await shippingService.getVendorShipments(
    vendor._id,
    { status, awbNumber, search, suborderId },
    parseInt(page),
    parseInt(limit)
  );

  return res.status(200).json(new ApiResponse(200, result, 'Vendor shipments retrieved'));
});

// ════════════════════════════════════════════════════════════════════════════════
// ADMIN SHIPMENT MANAGEMENT
// ════════════════════════════════════════════════════════════════════════════════

export const adminGetShipments = asyncWrapper(async (req, res) => {
  const { vendorId, status, awbNumber, courierName, search, dateFrom, dateTo, page = 1, limit = 20 } = req.query;

  const result = await shippingService.getShipments(
    { vendorId, status, awbNumber, courierName, search, dateFrom, dateTo },
    parseInt(page),
    parseInt(limit)
  );

  return res.status(200).json(new ApiResponse(200, result, 'Shipments retrieved'));
});

export const adminGetShippingStats = asyncWrapper(async (req, res) => {
  const stats = await shippingService.getShippingStats();
  return res.status(200).json(new ApiResponse(200, { stats }, 'Shipping statistics retrieved'));
});

export const adminGetShipmentDetail = asyncWrapper(async (req, res) => {
  const { id } = req.params;

  const shipment = await Shipment.findById(id)
    .populate('vendorId', 'storeName email phone')
    .populate('suborderId')
    .populate('parentOrderId');

  if (!shipment) throw new ApiError(404, 'Shipment not found', ERROR_CODES.NOT_FOUND);

  const trackingEvents = await ShipmentTrackingEvent.find({ shipmentId: id }).sort({ eventTime: -1 });
  const exceptions = await ShippingException.find({ shipmentId: id }).sort({ createdAt: -1 });

  return res.status(200).json(new ApiResponse(200, { shipment, trackingEvents, exceptions }, 'Shipment detail'));
});

export const adminCancelShipment = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const { reason } = req.body;

  const shipment = await shippingService.cancelShipment(id, reason || 'Cancelled by admin');
  return res.status(200).json(new ApiResponse(200, { shipment }, 'Shipment cancelled'));
});

export const adminRetryShipment = asyncWrapper(async (req, res) => {
  const { id } = req.params;

  const shipment = await shippingService.retryShipmentCreation(id, req.user._id);
  return res.status(200).json(new ApiResponse(200, { shipment }, 'Shipment retry initiated'));
});

// Admin: Get API error logs
export const adminGetShippingExceptions = asyncWrapper(async (req, res) => {
  const { page = 1, limit = 20, status } = req.query;
  const query = {};
  if (status) query.status = status;

  const [exceptions, total] = await Promise.all([
    ShippingException.find(query)
      .populate('shipmentId', 'awbNumber courierOrderId')
      .sort({ createdAt: -1 })
      .skip((parseInt(page) - 1) * parseInt(limit))
      .limit(parseInt(limit)),
    ShippingException.countDocuments(query),
  ]);

  return res.status(200).json(new ApiResponse(200, { exceptions, total }, 'Shipping exceptions retrieved'));
});

// ════════════════════════════════════════════════════════════════════════════════
// CANCELLATION & RETURNS
// ════════════════════════════════════════════════════════════════════════════════

export const cancelShipment = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const { reason } = req.body;

  // Role check: vendor can only cancel their own shipments
  if (req.user.role === 'VENDOR') {
    const vendor = await getVendorForUser(req.user._id, req);
    const shipment = await Shipment.findOne({ _id: id, vendorId: vendor._id });
    if (!shipment) throw new ApiError(404, 'Shipment not found', ERROR_CODES.NOT_FOUND);
  }

  const shipment = await shippingService.cancelShipment(id, reason || 'Cancelled by vendor');
  return res.status(200).json(new ApiResponse(200, { shipment }, 'Shipment cancelled'));
});

export const createReturnShipment = asyncWrapper(async (req, res) => {
  const { id } = req.params;

  if (req.user.role === 'VENDOR') {
    const vendor = await getVendorForUser(req.user._id, req);
    const shipment = await Shipment.findOne({ _id: id, vendorId: vendor._id });
    if (!shipment) throw new ApiError(404, 'Shipment not found', ERROR_CODES.NOT_FOUND);
  }

  const result = await shippingService.createReturnShipment(id, req.body);
  return res.status(201).json(new ApiResponse(201, result, 'Return shipment initiated'));
});

// ════════════════════════════════════════════════════════════════════════════════
// WEBHOOKS — Delhivery & Legacy Carrier
// ════════════════════════════════════════════════════════════════════════════════

export const handleDelhiveryWebhook = asyncWrapper(async (req, res) => {
  const expectedSecret = env.DELHIVERY_WEBHOOK_SECRET;
  if (env.NODE_ENV === 'production' && (!expectedSecret || expectedSecret === 'delhivery_webhook_demo')) {
    throw new ApiError(503, 'Delhivery webhook secret is not configured', ERROR_CODES.SERVICE_UNAVAILABLE || ERROR_CODES.INTERNAL_SERVER_ERROR);
  }
  if (expectedSecret && expectedSecret !== 'delhivery_webhook_demo') {
    const authHeader = String(req.headers.authorization || '');
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const providedSecret = String(
      req.headers['x-delhivery-webhook-secret'] ||
      req.headers['x-webhook-secret'] ||
      req.headers['x-api-key'] ||
      bearerToken ||
      ''
    ).trim();
    if (!providedSecret || providedSecret !== expectedSecret) {
      throw new ApiError(401, 'Unauthorized Delhivery webhook request', ERROR_CODES.UNAUTHORIZED);
    }
  }

  // Acknowledge only after webhook authenticity has been verified
  res.status(200).json({ status: 'received', message: 'Delhivery webhook acknowledged' });

  // Asynchronous tracking update
  try {
    const payload = req.body || {};
    const waybill =
      payload?.Shipment?.Waybill ||
      payload?.waybill ||
      payload?.awb ||
      payload?.Shipment?.AWB ||
      payload?.Waybill;

    const rawStatus =
      payload?.Shipment?.Status?.Status ||
      (typeof payload?.Shipment?.Status === 'string' ? payload?.Shipment?.Status : null) ||
      payload?.status ||
      payload?.Status?.Status ||
      payload?.current_status ||
      payload?.Status;

    if (waybill && rawStatus) {
      const { delhiveryProvider } = await import('../services/courier/delhiveryProvider.js');
      const mapped = delhiveryProvider.mapStatus(rawStatus);
      const shipment = await Shipment.findOne({ awbNumber: String(waybill).trim() });

      console.log(`[Delhivery Webhook] Waybill: ${waybill}, Raw Status: ${rawStatus} -> Mapped: ${mapped}`);

      if (shipment) {
        shipment.status = mapped;
        if (mapped === 'DELIVERED' && !shipment.deliveredAt) shipment.deliveredAt = new Date();
        if (mapped === 'PICKED_UP' && !shipment.pickedUpAt) shipment.pickedUpAt = new Date();
        await shipment.save();

        // Record tracking events if scans provided
        if (Array.isArray(payload?.Shipment?.Scans)) {
          for (const s of payload.Shipment.Scans) {
            const detail = s?.ScanDetail || s;
            const scanStatus = detail?.Scan || detail?.scan || rawStatus;
            const scanLocation = detail?.ScannedLocation || detail?.location || '';
            const scanTime = detail?.ScanDateTime ? new Date(detail.ScanDateTime) : new Date();
            const scanDesc = detail?.Instructions || detail?.instructions || '';
            const eventId = `${waybill}_${scanTime.getTime()}_${scanStatus}`;

            await ShipmentTrackingEvent.findOneAndUpdate(
              { shipmentId: shipment._id, providerEventId: eventId },
              {
                shipmentId: shipment._id,
                provider: 'DELHIVERY',
                providerEventId: eventId,
                providerStatus: scanStatus,
                internalStatus: mapped,
                location: scanLocation,
                description: scanDesc,
                eventTime: scanTime,
              },
              { upsert: true, new: true }
            ).catch(() => {});
          }
        }

        const suborder = await VendorOrder.findById(shipment.suborderId);
        if (suborder) {
          suborder.status = mapped;
          if (mapped === 'DELIVERED' && !suborder.deliveredAt) {
            suborder.deliveredAt = new Date();
          }
          await suborder.save();
          await shippingService.syncMasterOrderStatus(suborder.parentOrderId);

          if (mapped === 'DELIVERED' && suborder.parentOrderId) {
            const { platformCommissionService } = await import('../services/platformCommissionService.js');
            await platformCommissionService.markOrderEligibleForSettlement(suborder.parentOrderId);
          }
        }
      }
    }
  } catch (err) {
    console.error('[Delhivery Webhook] Async processing error:', err.message);
  }
});

export const handleShiprocketWebhook = asyncWrapper(async (req, res) => {
  // Acknowledge immediately per Shiprocket requirements
  res.status(200).json({ status: 'received' });

  // Process asynchronously
  const apiKey = req.headers['x-api-key'] || '';
  shippingService.handleWebhook(req.body, apiKey).catch((err) => {
    console.error('[Shiprocket Webhook] Async processing error:', err);
  });
});
