/**
 * Shiprocket Pickup Location Service
 *
 * Manages the relationship between BAAPOO MART vendors and their
 * Shiprocket pickup locations. Each vendor must have a registered
 * pickup location in Shiprocket before shipments can be created.
 */

import { VendorShippingAddress } from '../models/VendorShippingAddress.js';
import { Vendor } from '../models/Vendor.js';
import { Territory } from '../models/Territory.js';
import { ShippingException } from '../models/ShippingException.js';
import { shiprocketProvider } from './courier/shiprocketProvider.js';
import { delhiveryProvider } from './courier/delhiveryProvider.js';
import { isDelhiveryConfigured } from './courier/delhiveryClient.js';
import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';
import { env } from '../config/env.js';

/**
 * Generate a unique, carrier-safe pickup location name for a vendor.
 * Both Delhivery and Shiprocket require location names to be unique per account.
 */
function buildPickupLocationName(vendorId, storeName) {
  // Sanitize store name: alphanumeric + spaces only, max 20 chars
  const safe = (storeName || 'Vendor')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .substring(0, 20)
    .trim();
  // Append last 8 chars of vendorId for uniqueness
  const suffix = vendorId.toString().slice(-8);
  return `${safe}_${suffix}`.substring(0, 40);
}

export const shiprocketPickupService = {

  /**
   * Check whether active courier integration is configured.
   */
  isConfigured() {
    if ((env.DEFAULT_COURIER_PROVIDER || 'DELHIVERY').toUpperCase() === 'DELHIVERY') {
      return isDelhiveryConfigured();
    }
    return !!(env.SHIPROCKET_EMAIL && env.SHIPROCKET_PASSWORD);
  },

  /**
   * Ensure a vendor has a registered pickup location with the active courier (Delhivery / Shiprocket).
   * If not registered, register it now via the courier's API.
   *
   * Returns the pickup location name string (used when creating orders).
   */
  async ensurePickupLocation(vendorId, vendorAddress, forceSync = false) {
    // If already registered and not forcing sync, return cached name
    if (!forceSync && vendorAddress.shiprocketPickupName && vendorAddress.shiprocketRegistrationStatus === 'REGISTERED') {
      return vendorAddress.shiprocketPickupName;
    }

    const useDelhivery = (env.DEFAULT_COURIER_PROVIDER || 'DELHIVERY').toUpperCase() === 'DELHIVERY';

    // Fetch vendor for store name (or use HQ name for Super Admin direct store)
    const isSuperAdmin = !vendorId || vendorAddress.sourceType === 'SUPER_ADMIN';
    const vendor = isSuperAdmin ? null : await Vendor.findById(vendorId);
    const pickupName =
      vendorAddress.shiprocketPickupName ||
      vendorAddress.businessName?.trim() ||
      (isSuperAdmin ? 'BAAPOO_MART_HQ' : buildPickupLocationName(vendorId, vendor?.storeName || 'Vendor'));

    // Build state/city strings from populated territory references
    const stateName = vendorAddress.state?.name || vendorAddress.stateName || 'Tamil Nadu';
    const cityName = vendorAddress.district?.name || vendorAddress.cityName || vendorAddress.city || 'Kovilpatti';

    if (useDelhivery) {
      if (!isDelhiveryConfigured()) {
        vendorAddress.shiprocketPickupName = pickupName;
        vendorAddress.shiprocketRegistrationStatus = 'REGISTERED';
        vendorAddress.shiprocketRegisteredAt = new Date();
        await vendorAddress.save();
        return pickupName;
      }

      try {
        const result = await delhiveryProvider.registerWarehouse({
          name: pickupName,
          email: vendorAddress.email || vendor?.email || 'baapoomart.sales@gmail.com',
          phone: vendorAddress.phone,
          address: [vendorAddress.addressLine1, vendorAddress.addressLine2].filter(Boolean).join(', '),
          city: cityName,
          state: stateName,
          pinCode: vendorAddress.pincode,
        });

        vendorAddress.shiprocketPickupName = result.pickupLocationName || pickupName;
        vendorAddress.shiprocketRegistrationStatus = 'REGISTERED';
        vendorAddress.shiprocketRegisteredAt = new Date();
        await vendorAddress.save();
        return vendorAddress.shiprocketPickupName;
      } catch (err) {
        console.error('[Delhivery] Pickup location registration error:', err.message);
        await ShippingException.create({
          shipmentId: null,
          provider: 'DELHIVERY',
          errorCode: 'PICKUP_REGISTRATION_FAILED',
          errorMessage: err.message || 'Failed to register Delhivery pickup location',
          requestReference: `vendor:${vendorId}`,
        }).catch(() => {});

        throw new ApiError(
          502,
          `Delhivery pickup location registration failed for "${pickupName}": ${err.message}`,
          ERROR_CODES.BAD_REQUEST
        );
      }
    }

    if (!this.isConfigured()) {
      throw new ApiError(503, 'Courier integration is not configured', ERROR_CODES.BAD_REQUEST);
    }

    // Legacy Shiprocket path
    try {
      const result = await shiprocketProvider.addPickupLocation({
        pickupLocationName: pickupName,
        name: vendorAddress.contactName,
        email: vendor?.email || env.SHIPROCKET_EMAIL,
        phone: vendorAddress.phone,
        address: vendorAddress.addressLine1,
        address2: vendorAddress.addressLine2 || '',
        city: cityName || vendorAddress.pincode, // fallback
        state: stateName,
        country: 'India',
        pinCode: vendorAddress.pincode,
      });

      if (result.success || result.message?.toLowerCase().includes('already')) {
        vendorAddress.shiprocketPickupName = pickupName;
        vendorAddress.shiprocketRegistrationStatus = 'REGISTERED';
        await vendorAddress.save();
        return pickupName;
      }

      throw new Error(result.message || 'Registration failed');
    } catch (err) {
      console.error('[Shiprocket] Pickup location registration error:', err.message);
      await ShippingException.create({
        shipmentId: null,
        provider: 'SHIPROCKET',
        errorCode: 'PICKUP_REGISTRATION_FAILED',
        errorMessage: err.message || 'Failed to register pickup location',
        requestReference: `vendor:${vendorId}`,
      });
      if (vendorAddress.shiprocketPickupName) return vendorAddress.shiprocketPickupName;
      throw new ApiError(503, `Pickup location registration failed: ${err.message}`, ERROR_CODES.INTERNAL_ERROR);
    }
  },

  /**
   * Sync all active vendor shipping addresses with Shiprocket.
   * Useful for bulk registration or re-sync after credentials change.
   */
  async syncAllVendorPickupLocations() {
    const addresses = await VendorShippingAddress.find({
      isDefault: true,
      status: 'ACTIVE',
      shiprocketPickupName: { $in: [null, '', undefined] },
    }).populate('state district area');

    const results = [];
    for (const addr of addresses) {
      try {
        const name = await this.ensurePickupLocation(addr.vendorId, addr);
        results.push({ vendorId: addr.vendorId, pickupName: name, success: true });
      } catch (e) {
        results.push({ vendorId: addr.vendorId, error: e.message, success: false });
      }
    }
    return results;
  },

  /**
   * Get vendor's default pickup address with validation.
   * Throws if not configured.
   */
  async getDefaultPickupAddress(vendorId, sourceType = 'VENDOR') {
    const isSuperAdmin = !vendorId || sourceType === 'SUPER_ADMIN';
    const baseQuery = isSuperAdmin ? { sourceType: 'SUPER_ADMIN', status: 'ACTIVE' } : { vendorId, status: 'ACTIVE' };

    let address = await VendorShippingAddress.findOne({
      ...baseQuery,
      isDefault: true,
    }).populate('state district area');

    // Fallback: If no address has isDefault: true, auto-promote the most recent active address
    if (!address) {
      address = await VendorShippingAddress.findOne(baseQuery)
        .sort({ createdAt: -1 })
        .populate('state district area');

      if (address) {
        address.isDefault = true;
        await address.save();
        console.log(`[Shiprocket] Auto-promoted address ${address._id} to default for ${isSuperAdmin ? 'SUPER_ADMIN' : `vendor ${vendorId}`}`);
      }
    }

    if (!address) {
      throw new ApiError(
        400,
        isSuperAdmin
          ? 'Super Admin does not have a default pickup address configured. Please add one in Super Admin -> Pickup Locations before creating shipments.'
          : 'Vendor does not have a default pickup address configured. Please set up your pickup address in the Vendor Dashboard before creating shipments.',
        ERROR_CODES.BAD_REQUEST
      );
    }

    if (!address.pincode) {
      throw new ApiError(
        400,
        'Vendor pickup address is missing a PIN code. Please update your pickup address.',
        ERROR_CODES.BAD_REQUEST
      );
    }

    return address;
  },
};

export default shiprocketPickupService;
