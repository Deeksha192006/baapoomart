import crypto from 'crypto';
import { env } from '../config/env.js';
import { Vendor } from '../models/Vendor.js';
import { VendorOrder } from '../models/VendorOrder.js';
import { VendorWithdrawal } from '../models/VendorWithdrawal.js';
import { VendorBusiness } from '../models/VendorBusiness.js';
import { VendorAddress } from '../models/VendorAddress.js';
import { VendorDocument } from '../models/VendorDocument.js';
import { VendorBankAccount } from '../models/VendorBankAccount.js';
import { VendorStatusHistory } from '../models/VendorStatusHistory.js';
import { Product } from '../models/Product.js';
import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';
import { vendorSubscriptionService } from './vendorSubscriptionService.js';
import { VendorLedger } from '../models/VendorLedger.js';
import { Settings } from '../models/Settings.js';
import { moneyUtils } from '../utils/moneyUtils.js';
import { logAdminAction } from './auditLogService.js';
import { Territory } from '../models/Territory.js';

export const vendorService = {
  async registerVendor(userId, vendorData) {
    const existing = await Vendor.findOne({ userId });
    if (existing) {
      throw new ApiError(400, 'Vendor profile already exists for this account', ERROR_CODES.CONFLICT);
    }

    const slug = vendorData.storeName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');

    const vendor = await Vendor.create({
      userId,
      ...vendorData,
      slug: `${slug}-${Math.floor(1000 + Math.random() * 9000)}`,
      status: 'PENDING', // Default to pending approval
    });

    return vendor;
  },

  async getVendorProfile(userId) {
    const vendor = await Vendor.findOne({ userId });
    if (!vendor) {
      throw new ApiError(404, 'Vendor profile not found. Please register as a vendor first.', ERROR_CODES.NOT_FOUND);
    }
    const business = await VendorBusiness.findOne({ vendorId: vendor._id });
    const location = await VendorAddress.findOne({ vendorId: vendor._id }).populate('state district talukArea', 'name');
    const kyc = await VendorDocument.findOne({ vendorId: vendor._id });
    const bank = await VendorBankAccount.findOne({ vendorId: vendor._id });
    
    return { 
      vendor, 
      business, 
      location, 
      kyc, 
      bank: bank ? (bank.toMaskedJSON ? bank.toMaskedJSON() : bank) : null 
    };
  },

  async updateVendorProfile(userId, payload) {
    const vendor = await Vendor.findOne({ userId });
    if (!vendor) throw new ApiError(404, 'Vendor not found', ERROR_CODES.NOT_FOUND);
    
    if (payload.storeName) vendor.storeName = payload.storeName;
    if (payload.description) vendor.description = payload.description;
    await vendor.save();

    if (payload.business) {
      const allowedBusinessFields = ['businessType', 'legalBusinessName', 'gstNumber', 'panNumber', 'cinNumber', 'udyamNumber', 'fssaiNumber', 'businessCategory', 'websiteUrl', 'supportEmail', 'supportPhone'];
      const safeBusiness = {};
      for (const k of allowedBusinessFields) {
        if (payload.business[k] !== undefined) safeBusiness[k] = payload.business[k];
      }
      if (Object.keys(safeBusiness).length > 0) {
        await VendorBusiness.findOneAndUpdate({ vendorId: vendor._id }, { $set: safeBusiness }, { upsert: true });
      }
    }
    if (payload.location) {
      const allowedLocFields = ['addressLine1', 'addressLine2', 'landmark', 'city', 'state', 'district', 'pincode', 'country'];
      const safeLoc = {};
      for (const k of allowedLocFields) {
        if (payload.location[k] !== undefined) safeLoc[k] = payload.location[k];
      }
      if (Object.keys(safeLoc).length > 0) {
        await VendorAddress.findOneAndUpdate({ vendorId: vendor._id }, { $set: safeLoc }, { upsert: true });
      }
    }

    // Changing sensitive fields triggers re-verification.
    if (payload.business && (payload.business.gstNumber || payload.business.panNumber)) {
      await VendorBusiness.findOneAndUpdate({ vendorId: vendor._id }, { $set: { gstStatus: 'PENDING' } });
      vendor.kycStatus = 'PENDING';
      vendor.status = 'UNDER_REVIEW';
      await vendor.save();
    }

    return await this.getVendorProfile(userId);
  },

  async updateVendorDocuments(userId, docType, payload) {
    const allowedDocTypes = ['identity', 'pan', 'gst', 'business', 'specialCategory'];
    if (!allowedDocTypes.includes(docType)) {
      throw new ApiError(400, 'Invalid document type specified', ERROR_CODES.BAD_REQUEST);
    }
    const uploadUrl = String(payload?.uploadUrl || '').trim();
    if (!uploadUrl || (!/^https?:\/\/.+/i.test(uploadUrl) && !/^data:(image\/(jpeg|jpg|png|webp)|application\/pdf);base64,/i.test(uploadUrl))) {
      throw new ApiError(400, 'Valid document URL or safe base64 image/PDF is required', ERROR_CODES.BAD_REQUEST);
    }

    const vendor = await Vendor.findOne({ userId });
    if (!vendor) throw new ApiError(404, 'Vendor not found', ERROR_CODES.NOT_FOUND);

    const kyc = await VendorDocument.findOne({ vendorId: vendor._id });
    if (!kyc) throw new ApiError(404, 'Documents not found', ERROR_CODES.NOT_FOUND);

    if (docType === 'identity') {
      kyc.identityDocumentUpload = uploadUrl;
      kyc.identityDocumentStatus = 'PENDING';
      kyc.identityDocumentReason = '';
    } else if (docType === 'pan') {
      kyc.panDocumentUpload = uploadUrl;
      kyc.panDocumentStatus = 'PENDING';
      kyc.panDocumentReason = '';
    } else if (docType === 'gst') {
      kyc.gstCertificateUpload = uploadUrl;
      kyc.gstCertificateStatus = 'PENDING';
      kyc.gstCertificateReason = '';
    } else if (docType === 'business') {
      kyc.businessProofUpload = uploadUrl;
      kyc.businessProofStatus = 'PENDING';
      kyc.businessProofReason = '';
    } else if (docType === 'specialCategory') {
      kyc.specialCategoryProofUpload = uploadUrl;
      kyc.specialCategoryProofStatus = 'PENDING';
      kyc.specialCategoryProofReason = '';
    }

    await kyc.save();
    
    vendor.kycStatus = 'PENDING';
    vendor.status = 'UNDER_REVIEW';
    await vendor.save();

    return kyc;
  },

  async updateVendorBank(userId, payload) {
    const vendor = await Vendor.findOne({ userId });
    if (!vendor) throw new ApiError(404, 'Vendor not found', ERROR_CODES.NOT_FOUND);

    const allowedBankFields = ['accountHolderName', 'accountNumber', 'ifscCode', 'bankName', 'branchName', 'upiId', 'cancelledChequeUpload'];
    const safeBank = {};
    for (const k of allowedBankFields) {
      if (payload?.[k] !== undefined) safeBank[k] = payload[k];
    }

    let bank = await VendorBankAccount.findOne({ vendorId: vendor._id });
    if (!bank) {
      bank = new VendorBankAccount({ vendorId: vendor._id });
    }
    
    Object.assign(bank, safeBank);
    bank.verificationStatus = 'PENDING';
    bank.rejectionReason = '';
    await bank.save();
    
    vendor.status = 'UNDER_REVIEW';
    await vendor.save();

    await logAdminAction({
      userId,
      action: 'VENDOR_BANK_UPDATED',
      entity: 'VendorBankAccount',
      entityId: String(bank._id),
      oldValue: null,
      newValue: { bankName: bank.bankName, maskedAccount: bank.accountNumberMasked },
    });
    
    return bank.toMaskedJSON ? bank.toMaskedJSON() : bank;
  },

  async getVendorStatusHistory(userId) {
    const vendor = await Vendor.findOne({ userId });
    if (!vendor) throw new ApiError(404, 'Vendor not found', ERROR_CODES.NOT_FOUND);

    return await VendorStatusHistory.find({ vendorId: vendor._id })
      .populate('changedBy', 'name')
      .sort({ createdAt: -1 });
  },

  async getVendorDashboard(vendorId) {
    const vendor = await Vendor.findById(vendorId);
    if (!vendor) throw new ApiError(404, 'Vendor not found', ERROR_CODES.NOT_FOUND);

    const now = new Date();
    const { VendorSubscription } = await import('../models/VendorSubscription.js');
    const { Subscription } = await import('../models/Subscription.js');

    const activeSubscription = await VendorSubscription.findOne({
      vendorId: vendor._id,
      subscriptionStatus: { $in: ['Active', 'ACTIVE'] },
      expiryDate: { $gt: now },
    }).populate('planId');

    const activeLegacySub = !activeSubscription ? await Subscription.findOne({
      entityType: 'VENDOR',
      entityId: vendor._id,
      status: 'ACTIVE',
      endDate: { $gt: now },
    }).populate('planId') : null;

    const hasActiveSub = Boolean(activeSubscription || activeLegacySub);
    const [orderAgg, recentOrders, productsCount, withdrawalAgg, withdrawals, location] = await Promise.all([
      VendorOrder.aggregate([
        { $match: { vendorId: vendor._id } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            computedSales: { $sum: { $ifNull: ['$itemsSubtotal', { $ifNull: ['$grandTotal', { $ifNull: ['$subtotal', 0] }] }] } },
            computedEarnings: { $sum: { $ifNull: ['$vendorEarning', 0] } },
          },
        },
      ]),
      VendorOrder.find({ vendorId }).sort({ createdAt: -1 }).limit(5).lean(),
      Product.countDocuments({ vendorId }),
      VendorWithdrawal.aggregate([
        { $match: { vendorId: vendor._id, status: 'APPROVED' } },
        { $group: { _id: null, total: { $sum: { $ifNull: ['$amount', 0] } } } },
      ]),
      VendorWithdrawal.find({ vendorId: vendor._id }).sort({ createdAt: -1 }).limit(10).lean(),
      VendorAddress.findOne({ vendorId: vendor._id }).populate('state district talukArea', 'name').lean(),
    ]);

    const orderSummary = orderAgg[0] || { totalOrders: 0, computedSales: 0, computedEarnings: 0 };
    const totalOrders = orderSummary.totalOrders || 0;

    // Auto-heal vendor merchant status if subscribed or vendor has balance/orders
    if ((hasActiveSub || (vendor.balance && vendor.balance > 0) || totalOrders > 0) && (!vendor.isPaid || vendor.paymentStatus !== 'PAID' || vendor.status !== 'APPROVED')) {
      vendor.isPaid = true;
      vendor.paymentStatus = 'PAID';
      vendor.status = 'APPROVED';
      if (activeSubscription) {
        vendor.subscriptionId = activeSubscription._id;
        vendor.subscriptionPlan = activeSubscription.planNameSnapshot || activeSubscription.planId?.name || '';
        vendor.subscriptionExpiry = activeSubscription.expiryDate;
      } else if (activeLegacySub) {
        vendor.subscriptionPlan = activeLegacySub.planId?.name || '';
        vendor.subscriptionExpiry = activeLegacySub.endDate;
      }
      await vendor.save();
    }

    const computedSales = orderSummary.computedSales || 0;
    const computedEarnings = orderSummary.computedEarnings || 0;
    const totalSales = (typeof vendor.totalSales === 'number' && vendor.totalSales > 0) ? vendor.totalSales : computedSales;
    const walletBalance = Number(vendor.balance || 0);
    const totalEarned = computedEarnings > 0 ? computedEarnings : walletBalance;
    const totalEarnings = walletBalance;
    const autoPaidOut = withdrawalAgg[0]?.total || 0;

    return {
      vendor,
      location,
      activeSubscription: activeSubscription || activeLegacySub,
      stats: {
        totalSales,
        totalEarnings,
        walletBalance,
        totalEarned,
        autoPaidOut,
        pendingBalance: vendor.pendingBalance || 0,
        totalOrders,
        productsCount,
        settlementCycleDays: 15,
      },
      recentOrders,
      withdrawals,
    };
  },

  async requestWithdrawal(vendorId, { amount, payoutDetails, idempotencyKey }) {
    throw new ApiError(
      400,
      'Manual payout requests are disabled. Your wallet earnings are settled automatically every 15 days without Super Admin approval.',
      ERROR_CODES.BAD_REQUEST
    );
  },

  async requestWithdrawalLegacy(vendorId, { amount, payoutDetails, idempotencyKey }) {
    const vendor = await Vendor.findById(vendorId);
    if (!vendor) throw new ApiError(404, 'Vendor not found', ERROR_CODES.NOT_FOUND);

    if (vendor.status !== 'APPROVED') {
      throw new ApiError(403, 'Only approved vendors can request withdrawals', ERROR_CODES.FORBIDDEN);
    }

    if (typeof amount !== 'number' || isNaN(amount) || !isFinite(amount) || amount <= 0 || Number(amount.toFixed(2)) !== amount) {
      throw new ApiError(400, 'Withdrawal amount must be a valid positive number with at most 2 decimal places', ERROR_CODES.BAD_REQUEST);
    }

    const roundedAmount = moneyUtils.roundMoney(amount);

    const minSetting = await Settings.findOne({ key: 'MIN_PAYOUT_AMOUNT' });
    const minPayout = minSetting && !isNaN(Number(minSetting.value)) ? Number(minSetting.value) : 100;
    if (roundedAmount < minPayout) {
      throw new ApiError(400, `Minimum withdrawal amount is ₹${minPayout}`, ERROR_CODES.BAD_REQUEST);
    }

    // Idempotency check: prevent duplicate withdrawal submission
    if (idempotencyKey) {
      const existing = await VendorWithdrawal.findOne({ idempotencyKey, vendorId });
      if (existing) {
        return existing;
      }
    }

    // Atomic conditional balance reservation to prevent race conditions and overdraws
    const updatedVendor = await Vendor.findOneAndUpdate(
      {
        _id: vendorId,
        balance: { $gte: roundedAmount },
      },
      {
        $inc: {
          balance: -roundedAmount,
          pendingBalance: roundedAmount,
        },
      },
      { new: true }
    );

    if (!updatedVendor) {
      throw new ApiError(400, 'Insufficient available balance for withdrawal', ERROR_CODES.BAD_REQUEST);
    }

    const withdrawal = await VendorWithdrawal.create({
      vendorId,
      amount: roundedAmount,
      payoutDetails,
      idempotencyKey: idempotencyKey || undefined,
      status: 'PENDING',
    });

    // Create double-entry audit record in VendorLedger
    await VendorLedger.create({
      vendorId,
      transactionType: 'WITHDRAWAL_RESERVE',
      credit: 0,
      debit: roundedAmount,
      balanceSnapshot: updatedVendor.balance,
      description: `Reserved ₹${roundedAmount} for withdrawal request #${withdrawal._id}`,
      referenceId: withdrawal._id.toString(),
    });

    return withdrawal;
  },

  async payVendorActivationFee(userId, { paymentMethod = 'RAZORPAY', transactionId, razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
    const vendor = await Vendor.findOne({ userId });
    if (!vendor) throw new ApiError(404, 'Vendor profile not found', ERROR_CODES.NOT_FOUND);

    if (vendor.isPaid && vendor.paymentStatus === 'PAID') {
      return vendor;
    }

    const requiresLiveSignature = env.NODE_ENV === 'production' && env.RAZORPAY_KEY_ID !== 'rzp_test_demo';
    if (requiresLiveSignature) {
      if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
        throw new ApiError(400, 'Verified Razorpay payment signature is required for vendor activation', ERROR_CODES.BAD_REQUEST);
      }
      const generated = crypto
        .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest('hex');
      const a = crypto.createHash('sha256').update(generated).digest();
      const b = crypto.createHash('sha256').update(String(razorpaySignature)).digest();
      if (!crypto.timingSafeEqual(a, b)) {
        throw new ApiError(400, 'Invalid Razorpay activation signature', ERROR_CODES.BAD_REQUEST);
      }
    }

    vendor.isPaid = true;
    vendor.paymentStatus = 'PAID';
    vendor.paidAmount = 1999;
    vendor.paymentDate = new Date();
    vendor.paymentTransactionId = razorpayPaymentId || transactionId || `txn_vendor_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    vendor.status = 'APPROVED'; // Auto approve upon payment
    await vendor.save();

    await logAdminAction({
      userId,
      action: 'VENDOR_ACTIVATION_PAYMENT_COMPLETED',
      entity: 'Vendor',
      entityId: String(vendor._id),
      oldValue: { isPaid: false, paymentStatus: 'UNPAID' },
      newValue: { isPaid: true, paymentStatus: 'PAID', paidAmount: 1999 },
    });

    return vendor;
  },

  async checkVendorEligibility(userId) {
    const vendor = await Vendor.findOne({ userId });
    if (!vendor) throw new ApiError(404, 'Vendor not found', ERROR_CODES.NOT_FOUND);

    const now = new Date();
    const { VendorSubscription } = await import('../models/VendorSubscription.js');
    const { Subscription } = await import('../models/Subscription.js');

    const activeVendorSub = await VendorSubscription.findOne({
      vendorId: vendor._id,
      subscriptionStatus: { $in: ['Active', 'ACTIVE'] },
      expiryDate: { $gt: now },
    });

    const activeLegacySub = !activeVendorSub ? await Subscription.findOne({
      entityType: 'VENDOR',
      entityId: vendor._id,
      status: 'ACTIVE',
      endDate: { $gt: now },
    }) : null;

    const hasActiveSub = Boolean(activeVendorSub || activeLegacySub);

    // If subscribed, auto-sync vendor paid status and approval
    if (hasActiveSub && (!vendor.isPaid || vendor.paymentStatus !== 'PAID' || vendor.status !== 'APPROVED')) {
      vendor.isPaid = true;
      vendor.paymentStatus = 'PAID';
      vendor.status = 'APPROVED';
      if (activeVendorSub) {
        vendor.subscriptionId = activeVendorSub._id;
        vendor.subscriptionPlan = activeVendorSub.planNameSnapshot || '';
        vendor.subscriptionExpiry = activeVendorSub.expiryDate;
      } else if (activeLegacySub) {
        vendor.subscriptionExpiry = activeLegacySub.endDate;
      }
      await vendor.save();
    }

    if (!vendor.isPaid && vendor.paymentStatus !== 'PAID' && !hasActiveSub) {
      throw new ApiError(403, 'Vendor subscription or platform activation payment required to unlock product management.', ERROR_CODES.FORBIDDEN);
    }

    if (vendor.status !== 'APPROVED' && !hasActiveSub) {
      throw new ApiError(403, 'Vendor account is not approved for product management', ERROR_CODES.FORBIDDEN);
    }

    return vendor;
  },
};
