import { vendorService } from '../services/vendorService.js';
import { productService } from '../services/productService.js';
import { Vendor } from '../models/Vendor.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';
import { asyncWrapper } from '../utils/asyncWrapper.js';
import { resolveVendorForRequest } from '../utils/resolveVendor.js';

export const registerVendor = asyncWrapper(async (req, res) => {
  const vendor = await vendorService.registerVendor(req.user._id, req.body);
  return res.status(201).json(new ApiResponse(201, { vendor }, 'Vendor registration submitted successfully'));
});

export const payVendorActivationFee = asyncWrapper(async (req, res) => {
  const { paymentMethod, transactionId } = req.body;
  const vendor = await vendorService.payVendorActivationFee(req.user._id, { paymentMethod, transactionId });
  return res.status(200).json(new ApiResponse(200, { vendor }, 'Vendor platform payment completed successfully! All merchant options are now fully unlocked and enabled.'));
});

export const getVendorProfile = asyncWrapper(async (req, res) => {
  try {
    const profile = await vendorService.getVendorProfile(req.user._id);
    return res.status(200).json(new ApiResponse(200, profile, 'Vendor profile retrieved'));
  } catch (err) {
    if (['ADMIN', 'SUPER_ADMIN'].includes(req.user?.role)) {
      const previewVendor = await resolveVendorForRequest(req);
      if (previewVendor) {
        const profile = await vendorService.getVendorProfile(previewVendor.userId);
        return res.status(200).json(new ApiResponse(200, profile, 'Vendor profile retrieved'));
      }
      return res.status(200).json(new ApiResponse(200, { vendor: null, business: null, location: null, kyc: null, bank: null }, 'Vendor profile retrieved'));
    }
    throw err;
  }
});

export const updateVendorProfile = asyncWrapper(async (req, res) => {
  const profile = await vendorService.updateVendorProfile(req.user._id, req.body);
  return res.status(200).json(new ApiResponse(200, profile, 'Vendor profile updated'));
});

export const updateVendorDocuments = asyncWrapper(async (req, res) => {
  const { docType } = req.params;
  const kyc = await vendorService.updateVendorDocuments(req.user._id, docType, req.body);
  return res.status(200).json(new ApiResponse(200, { kyc }, 'Vendor documents updated'));
});

export const updateVendorBank = asyncWrapper(async (req, res) => {
  const bank = await vendorService.updateVendorBank(req.user._id, req.body);
  return res.status(200).json(new ApiResponse(200, { bank }, 'Vendor bank updated'));
});

export const getVendorStatusHistory = asyncWrapper(async (req, res) => {
  try {
    const history = await vendorService.getVendorStatusHistory(req.user._id);
    return res.status(200).json(new ApiResponse(200, { history }, 'Vendor status history retrieved'));
  } catch (err) {
    if (['ADMIN', 'SUPER_ADMIN'].includes(req.user?.role)) {
      const previewVendor = await resolveVendorForRequest(req);
      if (previewVendor) {
        const history = await vendorService.getVendorStatusHistory(previewVendor.userId);
        return res.status(200).json(new ApiResponse(200, { history }, 'Vendor status history retrieved'));
      }
      return res.status(200).json(new ApiResponse(200, { history: [] }, 'Vendor status history retrieved'));
    }
    throw err;
  }
});

export const getVendorDashboard = asyncWrapper(async (req, res) => {
  let vendor = await Vendor.findOne({ userId: req.user._id });
  if (!vendor && (req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN')) {
    vendor = await Vendor.findOne();
  }
  if (!vendor) throw new ApiError(404, 'Vendor profile not found', ERROR_CODES.NOT_FOUND);
  const dashboardData = await vendorService.getVendorDashboard(vendor._id);
  return res.status(200).json(new ApiResponse(200, dashboardData, 'Vendor dashboard retrieved'));
});

export const createVendorProduct = asyncWrapper(async (req, res) => {
  const vendor = await vendorService.checkVendorEligibility(req.user._id);
  const product = await productService.createProduct(vendor._id, req.body);

  const { logVendorActivity } = await import('../services/vendorActivityService.js');
  await logVendorActivity({
    vendorId: vendor._id,
    actorId: req.user._id,
    actorRole: 'VENDOR',
    actorName: req.user.name,
    eventType: 'PRODUCT_CREATED',
    description: `Vendor added new product: "${product.name}" (SKU: ${product.sku || 'N/A'}, Price: ₹${product.price})`,
    metadata: { productId: product._id, sku: product.sku, price: product.price, stock: product.stock },
    ipAddress: req.ip,
  });

  return res.status(201).json(new ApiResponse(201, { product }, 'Vendor product created'));
});

export const getVendorProducts = asyncWrapper(async (req, res) => {
  try {
    const vendorProfile = await vendorService.getVendorProfile(req.user._id);
    const result = await productService.getVendorProducts(vendorProfile.vendor._id, req.query);
    return res.status(200).json(new ApiResponse(200, result, 'Vendor products retrieved'));
  } catch (err) {
    if (req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN') {
      const { Vendor } = await import('../models/Vendor.js');
      const firstVendor = await Vendor.findOne();
      if (firstVendor) {
        const result = await productService.getVendorProducts(firstVendor._id, req.query);
        return res.status(200).json(new ApiResponse(200, result, 'Vendor products retrieved (Admin view)'));
      }
      return res.status(200).json(new ApiResponse(200, {
        products: [],
        stats: { total: 0, DRAFT: 0, PENDING_APPROVAL: 0, APPROVED: 0, REJECTED: 0, ACTIVE: 0, INACTIVE: 0 },
        total: 0,
        page: 1,
        pages: 1
      }, 'No products found'));
    }
    throw err;
  }
});

export const getVendorProductById = asyncWrapper(async (req, res) => {
  const { Product } = await import('../models/Product.js');
  let query = { _id: req.params.id, isDeleted: false };
  
  if (req.user?.role !== 'ADMIN' && req.user?.role !== 'SUPER_ADMIN') {
    const vendorProfile = await vendorService.getVendorProfile(req.user._id);
    query.vendorId = vendorProfile.vendor._id;
  }
  
  const product = await Product.findOne(query).populate('categoryId', 'name slug');
  if (!product) {
    throw new (await import('../utils/ApiError.js')).ApiError(404, 'Product not found', 'NOT_FOUND');
  }
  return res.status(200).json(new ApiResponse(200, { product }, 'Vendor product retrieved'));
});

export const updateVendorProduct = asyncWrapper(async (req, res) => {
  const vendor = await vendorService.checkVendorEligibility(req.user._id);
  const product = await productService.updateProduct(req.params.id, vendor._id, req.body);

  const { logVendorActivity } = await import('../services/vendorActivityService.js');
  await logVendorActivity({
    vendorId: vendor._id,
    actorId: req.user._id,
    actorRole: 'VENDOR',
    actorName: req.user.name,
    eventType: 'PRODUCT_UPDATED',
    description: `Vendor updated product: "${product.name}"`,
    metadata: { productId: product._id, price: product.price, stock: product.stock },
    ipAddress: req.ip,
  });

  return res.status(200).json(new ApiResponse(200, { product }, 'Vendor product updated'));
});

export const deleteVendorProduct = asyncWrapper(async (req, res) => {
  const vendor = await vendorService.checkVendorEligibility(req.user._id);
  const product = await productService.softDeleteProduct(req.params.id, vendor._id);

  const { logVendorActivity } = await import('../services/vendorActivityService.js');
  await logVendorActivity({
    vendorId: vendor._id,
    actorId: req.user._id,
    actorRole: 'VENDOR',
    actorName: req.user.name,
    eventType: 'PRODUCT_STATUS_CHANGED',
    description: `Vendor deleted product: "${product.name}"`,
    metadata: { productId: product._id, isDeleted: true },
    ipAddress: req.ip,
  });

  return res.status(200).json(new ApiResponse(200, { product }, 'Vendor product deleted'));
});

export const changeVendorProductStatus = asyncWrapper(async (req, res) => {
  const vendor = await vendorService.checkVendorEligibility(req.user._id);
  const { status } = req.body;
  const product = await productService.changeVendorProductStatus(req.params.id, vendor._id, status);

  const { logVendorActivity } = await import('../services/vendorActivityService.js');
  await logVendorActivity({
    vendorId: vendor._id,
    actorId: req.user._id,
    actorRole: 'VENDOR',
    actorName: req.user.name,
    eventType: 'PRODUCT_STATUS_CHANGED',
    description: `Vendor changed status of product "${product.name}" to ${status}`,
    metadata: { productId: product._id, status },
    ipAddress: req.ip,
  });

  return res.status(200).json(new ApiResponse(200, { product }, `Product status changed to ${status}`));
});

export const requestWithdrawal = asyncWrapper(async (req, res) => {
  const vendorProfile = await vendorService.getVendorProfile(req.user._id);
  const vendorId = vendorProfile.vendor ? vendorProfile.vendor._id : vendorProfile._id;
  const withdrawal = await vendorService.requestWithdrawal(vendorId, req.body);
  return res.status(201).json(new ApiResponse(201, { withdrawal }, 'Withdrawal request submitted'));
});

export const getVendorOrders = asyncWrapper(async (req, res) => {
  let vendor = await Vendor.findOne({ userId: req.user._id }).lean();
  if (!vendor && (req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN') && req.query.vendorId) {
    vendor = await Vendor.findById(req.query.vendorId).lean();
  }
  if (!vendor) {
    return res.status(200).json(new ApiResponse(200, { orders: [] }, 'No vendor orders found'));
  }
  const { VendorOrder } = await import('../models/VendorOrder.js');

  const parsedPage = Math.max(1, parseInt(req.query.page, 10) || 1);
  const parsedLimit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));
  const skip = (parsedPage - 1) * parsedLimit;

  const [orders, total] = await Promise.all([
    VendorOrder.find({ vendorId: vendor._id })
      .populate('userId', 'name email phone')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    VendorOrder.countDocuments({ vendorId: vendor._id }),
  ]);

  return res.status(200).json(
    new ApiResponse(200, { orders, total, page: parsedPage, limit: parsedLimit }, 'Vendor orders retrieved')
  );
});

export const getVendorOrderById = asyncWrapper(async (req, res) => {
  let vendor = await Vendor.findOne({ userId: req.user._id }).lean();
  if (!vendor && (req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN') && req.query.vendorId) {
    vendor = await Vendor.findById(req.query.vendorId).lean();
  }
  if (!vendor) {
    throw new ApiError(404, 'Vendor profile not found', ERROR_CODES.NOT_FOUND);
  }
  const { VendorOrder } = await import('../models/VendorOrder.js');

  const orderObj = await VendorOrder.findOne({
    _id: req.params.id,
    vendorId: vendor._id
  }).populate('userId', 'name email phone').lean();
  
  if (!orderObj) {
    throw new (await import('../utils/ApiError.js')).ApiError(404, 'Order not found', 'NOT_FOUND');
  }

  if (orderObj.parentOrderId) {
    const { Order } = await import('../models/Order.js');
    const parent = await Order.findById(orderObj.parentOrderId).select('shippingAddress deliveryAddressSnapshot').lean();
    if (parent) {
      orderObj.shippingAddress = parent.shippingAddress || parent.deliveryAddressSnapshot;
      orderObj.deliveryAddressSnapshot = parent.deliveryAddressSnapshot;
    }
  }
    
  return res.status(200).json(new ApiResponse(200, { order: orderObj }, 'Vendor order retrieved'));
});
