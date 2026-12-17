import mongoose from 'mongoose';
import { Order } from '../models/Order.js';
import { VendorOrder } from '../models/VendorOrder.js';
import { Vendor } from '../models/Vendor.js';
import { VendorSettlement } from '../models/VendorSettlement.js';
import { VendorReferralCommission } from '../models/VendorReferralCommission.js';
import { Commission } from '../models/Commission.js';
import { VendorLedger } from '../models/VendorLedger.js';
import { PlatformLedger } from '../models/PlatformLedger.js';
import { User } from '../models/User.js';
import { moneyUtils } from '../utils/moneyUtils.js';

const FIXED_COMMISSION_PERCENT = 0; // Stage 1: Platform Fee removed (0%)
const PRODUCT_UNIT_COMMISSION_PERCENT = 6; // Stage 2: 6% per product purchased directly on order sales (5% + 1% extra)
const FIXED_REFERRAL_COMMISSION_PERCENT = 3; // Direct Vendor Referral Commission (if applicable)

export const platformCommissionService = {
  /**
   * Helper: Resolves the unique direct referrer vendor for a given vendor.
   * Strictly enforces One-to-One relationship (no multi-level).
   * Prevents self-referral and circular loops.
   */
  async getDirectReferrerVendor(vendorId, sessionArg = null) {
    if (!vendorId) return null;
    const session = sessionArg && typeof sessionArg.inTransaction === 'function' ? sessionArg : null;
    const vendorIdStr = vendorId._id ? vendorId._id.toString() : vendorId.toString();

    let query = Vendor.findById(vendorIdStr);
    if (session) query = query.session(session);
    const vendor = await query;
    if (!vendor) return null;

    // 1. Direct field on Vendor
    if (vendor.referredByVendorId) {
      const refVIdStr = vendor.referredByVendorId.toString();
      if (refVIdStr !== vendorIdStr) {
        let refQuery = Vendor.findById(refVIdStr);
        if (session) refQuery = refQuery.session(session);
        const refVendor = await refQuery;
        if (refVendor && refVendor._id.toString() !== vendorIdStr) {
          // Check circular loop: does refVendor point back to vendor?
          if (refVendor.referredByVendorId && refVendor.referredByVendorId.toString() === vendorIdStr) {
            return null;
          }
          return refVendor;
        }
      }
    }

    // 2. Direct field on User
    if (vendor.userId) {
      const vendorUserIdStr = vendor.userId.toString();
      let uQuery = User.findById(vendorUserIdStr);
      if (session) uQuery = uQuery.session(session);
      const user = await uQuery;

      if (user && user.referredBy) {
        const referrerUserIdStr = user.referredBy.toString();
        if (referrerUserIdStr !== vendorUserIdStr) {
          let refVQuery = Vendor.findOne({ userId: referrerUserIdStr });
          if (session) refVQuery = refVQuery.session(session);
          const refVendor = await refVQuery;
          if (refVendor && refVendor._id.toString() !== vendorIdStr) {
            // Check circular loop
            if (refVendor.referredByVendorId && refVendor.referredByVendorId.toString() === vendorIdStr) {
              return null;
            }
            if (!vendor.referredByVendorId) {
              vendor.referredByVendorId = refVendor._id;
              vendor.referredByUserId = user.referredBy;
              await vendor.save(session ? { session } : {});
            }
            return refVendor;
          }
        }
      }

      // 3. Direct record in ReferralRelationship (referralType: 'VENDOR')
      const { ReferralRelationship } = await import('../models/ReferralRelationship.js');
      let relQuery = ReferralRelationship.findOne({ referredUserId: vendor.userId, referralType: 'VENDOR' });
      if (session) relQuery = relQuery.session(session);
      const rel = await relQuery;

      if (rel && rel.referrerId) {
        const relRefUserIdStr = rel.referrerId.toString();
        if (relRefUserIdStr !== vendorUserIdStr) {
          let refVQuery = Vendor.findOne({ userId: relRefUserIdStr });
          if (session) refVQuery = refVQuery.session(session);
          const refVendor = await refVQuery;
          if (refVendor && refVendor._id.toString() !== vendorIdStr) {
            // Check circular loop
            if (refVendor.referredByVendorId && refVendor.referredByVendorId.toString() === vendorIdStr) {
              return null;
            }
            if (!vendor.referredByVendorId) {
              vendor.referredByVendorId = refVendor._id;
              vendor.referredByUserId = rel.referrerId;
              await vendor.save(session ? { session } : {});
            }
            return refVendor;
          }
        }
      }
    }

    return null;
  },

  /**
   * Two-Stage Dynamic Commission Engine:
   * - Stage 1 (Platform Fee): 5% of total sales amount -> remaining = sales - platformFee
   * - Stage 2 (Product-Based Commission): (totalProductsCount * 5)% of remaining amount
   * - Stage 3: Total Super Admin Earnings = platformFee + productCommission;
   *            Seller Net Earnings = totalSales - totalSuperAdminCommission (less referral if applicable)
   */
  calculateTwoStage(salesAmount, totalProductsCount = 1, hasReferrer = false) {
    const totalSales = moneyUtils.roundMoney(Math.max(0, Number(salesAmount) || 0));
    const productCount = Math.max(0, Math.round(Number(totalProductsCount) || 0));
    const platformFeeRate = FIXED_COMMISSION_PERCENT; // 0% (platform fee removed)
    const productCommissionRate = productCount * PRODUCT_UNIT_COMMISSION_PERCENT; // N * 6%
    const referralRate = hasReferrer ? FIXED_REFERRAL_COMMISSION_PERCENT : 0;

    if (totalSales <= 0 || productCount <= 0) {
      return {
        totalSalesAmount: totalSales,
        totalProductsCount: productCount,
        platformFeeRate,
        platformFeeAmount: 0,
        remainingAfterPlatformFee: totalSales,
        productCommissionRate,
        productCommissionAmount: 0,
        totalSuperAdminCommission: 0,
        sellerNetEarnings: totalSales,
        commissionRate: platformFeeRate + productCommissionRate,
        platformCommissionRate: platformFeeRate,
        platformCommission: 0,
        referralRate,
        referralCommissionRate: referralRate,
        referralCommission: 0,
        vendorProceeds: totalSales,
        vendorShare: totalSales,
        vendorPayout: totalSales,
        saleAmount: totalSales,
        units: productCount,
        vendorShareRate: 100,
      };
    }

    // Stage 1: 5% Platform Fee on total order sales amount
    const platformFeeAmount = moneyUtils.calculatePercentage(totalSales, platformFeeRate);
    const remainingAfterPlatformFee = moneyUtils.subtractMoney(totalSales, platformFeeAmount);

    // Stage 2: (Number of Products * 5)% on remaining amount after platform fee
    const rawProductCommission = moneyUtils.calculatePercentage(remainingAfterPlatformFee, productCommissionRate);
    const productCommissionAmount = Math.min(remainingAfterPlatformFee, rawProductCommission);

    // Stage 3: Total Super Admin Earnings & Seller Net Earnings
    const totalSuperAdminCommission = moneyUtils.addMoney(platformFeeAmount, productCommissionAmount);
    const afterAdminEarnings = moneyUtils.subtractMoney(totalSales, totalSuperAdminCommission);
    const referralCommission = hasReferrer
      ? Math.min(afterAdminEarnings, moneyUtils.calculatePercentage(totalSales, referralRate))
      : 0;
    const sellerNetEarnings = moneyUtils.subtractMoney(afterAdminEarnings, referralCommission);

    return {
      totalSalesAmount: totalSales,
      totalProductsCount: productCount,
      platformFeeRate,
      platformFeeAmount,
      remainingAfterPlatformFee,
      productCommissionRate,
      productCommissionAmount,
      totalSuperAdminCommission,
      sellerNetEarnings,
      // Backward-compatible aliases consumed by existing suborders/ledgers
      saleAmount: totalSales,
      units: productCount,
      commissionRate: platformFeeRate + productCommissionRate,
      platformCommissionRate: platformFeeRate,
      platformCommission: totalSuperAdminCommission,
      referralRate,
      referralCommissionRate: referralRate,
      referralCommission,
      vendorProceeds: sellerNetEarnings,
      vendorShare: sellerNetEarnings,
      vendorPayout: sellerNetEarnings,
      vendorShareRate: totalSales > 0 ? moneyUtils.roundMoney((sellerNetEarnings / totalSales) * 100) : 0,
    };
  },

  /**
   * Computes order-level two-stage commissionSummary AND exact penny-reconciled line allocations.
   */
  calculateOrderCommission(items = [], hasReferrerByVendor = {}) {
    const safeItems = Array.isArray(items) ? items : [];
    const totalSalesAmount = safeItems.reduce(
      (sum, item) => moneyUtils.addMoney(sum, Number(item.lineTotal ?? (Number(item.unitPrice ?? item.price ?? 0) * (Number(item.quantity) || 1))) || 0),
      0
    );
    const totalProductsCount = safeItems.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);

    const summaryCalc = this.calculateTwoStage(totalSalesAmount, totalProductsCount, false);
    const summary = {
      totalSalesAmount: summaryCalc.totalSalesAmount,
      totalProductsCount: summaryCalc.totalProductsCount,
      platformFeeRate: summaryCalc.platformFeeRate,
      platformFeeAmount: summaryCalc.platformFeeAmount,
      remainingAfterPlatformFee: summaryCalc.remainingAfterPlatformFee,
      productCommissionRate: summaryCalc.productCommissionRate,
      productCommissionAmount: summaryCalc.productCommissionAmount,
      totalSuperAdminCommission: summaryCalc.totalSuperAdminCommission,
      sellerNetEarnings: summaryCalc.sellerNetEarnings,
      calculatedAt: new Date(),
      version: 3,
    };

    let allocatedPlatformFee = 0;
    let allocatedProductComm = 0;
    const itemBreakdowns = safeItems.map((item, idx) => {
      const lineAmount = moneyUtils.roundMoney(
        Number(item.lineTotal ?? (Number(item.unitPrice ?? item.price ?? 0) * (Number(item.quantity) || 1))) || 0
      );
      const isLast = idx === safeItems.length - 1;

      let itemPlatformFee = isLast
        ? moneyUtils.subtractMoney(summary.platformFeeAmount, allocatedPlatformFee)
        : moneyUtils.calculatePercentage(lineAmount, summary.platformFeeRate);
      itemPlatformFee = Math.max(0, Math.min(lineAmount, itemPlatformFee));
      allocatedPlatformFee = moneyUtils.addMoney(allocatedPlatformFee, itemPlatformFee);

      const itemRemaining = moneyUtils.subtractMoney(lineAmount, itemPlatformFee);

      let itemProductComm = isLast
        ? moneyUtils.subtractMoney(summary.productCommissionAmount, allocatedProductComm)
        : moneyUtils.calculatePercentage(itemRemaining, summary.productCommissionRate);
      itemProductComm = Math.max(0, Math.min(itemRemaining, itemProductComm));
      allocatedProductComm = moneyUtils.addMoney(allocatedProductComm, itemProductComm);

      const totalItemCommission = moneyUtils.addMoney(itemPlatformFee, itemProductComm);
      const vId = item.vendorId?._id ? item.vendorId._id.toString() : (item.vendorId ? item.vendorId.toString() : null);
      const hasReferrer = Boolean(vId && hasReferrerByVendor[vId]);
      const afterAdmin = moneyUtils.subtractMoney(lineAmount, totalItemCommission);
      const referralRate = hasReferrer ? FIXED_REFERRAL_COMMISSION_PERCENT : 0;
      const referralCommission = hasReferrer
        ? Math.min(afterAdmin, moneyUtils.calculatePercentage(lineAmount, referralRate))
        : 0;
      const vendorShare = moneyUtils.subtractMoney(afterAdmin, referralCommission);

      return {
        lineAmount,
        platformFeeRate: summary.platformFeeRate,
        platformFeeAmount: itemPlatformFee,
        remainingAfterPlatformFee: itemRemaining,
        productCommissionRate: summary.productCommissionRate,
        productCommissionAmount: itemProductComm,
        commissionRate: summary.platformFeeRate + summary.productCommissionRate,
        platformCommission: totalItemCommission,
        referralRate,
        referralCommission,
        vendorShare,
      };
    });

    return { summary, itemBreakdowns };
  },

  calculateLine(unitSellingPrice, quantity = 1, hasReferrer = false) {
    const unitPrice = Number(unitSellingPrice) || 0;
    const qty = Math.max(1, Number(quantity) || 1);
    const lineAmount = moneyUtils.roundMoney(unitPrice * qty);
    const calc = this.calculateTwoStage(lineAmount, qty, hasReferrer);
    return {
      ...calc,
      unitPrice,
      quantity: qty,
      lineAmount,
    };
  },

  /**
   * Pure calculation using Two-Stage Commission Logic:
   * 5% Platform Fee + (units * 5%) Product Commission on remaining amount
   */
  calculate(amount, units = 1, hasReferrer = false) {
    return this.calculateTwoStage(amount, units, hasReferrer);
  },

  /**
   * Called when order is placed or paid.
   * Snapshots fixed 5% commission on each eligible product line in PENDING_DELIVERY status.
   */
  async recordOrderCommission(orderId, sessionArg = null) {
    const session = sessionArg && typeof sessionArg.inTransaction === 'function' ? sessionArg : null;
    const opts = session ? { session } : {};

    let orderQuery = Order.findById(orderId);
    if (session) orderQuery = orderQuery.session(session);
    const order = await orderQuery;
    if (!order) return;

    let adminQuery = User.findOne({ role: 'SUPER_ADMIN' });
    if (session) adminQuery = adminQuery.session(session);
    const adminUser = await adminQuery;
    const adminUserId = adminUser ? adminUser._id : null;

    let subordersQuery = VendorOrder.find({ parentOrderId: orderId });
    if (session) subordersQuery = subordersQuery.session(session);
    const suborders = await subordersQuery;

    let orderUpdated = false;

    // Compute or reuse idempotent two-stage order commissionSummary once per order
    const hasReferrerByVendor = {};
    for (const suborder of suborders) {
      if (!suborder.vendorId || suborder.sourceType === 'SUPER_ADMIN') continue;
      const directReferrerVendor = await this.getDirectReferrerVendor(suborder.vendorId, session);
      if (directReferrerVendor) {
        hasReferrerByVendor[suborder.vendorId.toString()] = directReferrerVendor;
      }
    }

    const hasSavedSummary =
      order.commissionSummary &&
      order.commissionSummary.version === 3 &&
      Number(order.commissionSummary.platformFeeRate || 0) === 0 &&
      Number(order.commissionSummary.totalProductsCount || 0) > 0;
    if (!hasSavedSummary && Array.isArray(order.items) && order.items.length > 0) {
      const { summary, itemBreakdowns } = this.calculateOrderCommission(order.items, hasReferrerByVendor);
      order.commissionSummary = summary;
      order.items.forEach((item, idx) => {
        const b = itemBreakdowns[idx];
        if (!b) return;
        item.platformFeeRate = b.platformFeeRate;
        item.platformFeeAmount = b.platformFeeAmount;
        item.remainingAfterPlatformFee = b.remainingAfterPlatformFee;
        item.productCommissionRate = b.productCommissionRate;
        item.productCommissionAmount = b.productCommissionAmount;
        item.commissionRate = b.commissionRate;
        item.platformCommission = b.platformCommission;
        item.vendorShare = b.vendorShare;
        const vId = item.vendorId ? item.vendorId.toString() : null;
        const refV = vId ? hasReferrerByVendor[vId] : null;
        item.referrerVendorId = refV ? refV._id : null;
        item.referralCommissionRate = b.referralRate;
        item.referralCommission = b.referralCommission;
      });
      orderUpdated = true;
    }

    // Process each Vendor suborder and its eligible product lines
    for (const suborder of suborders) {
      if (!suborder.vendorId || suborder.sourceType === 'SUPER_ADMIN') {
        continue;
      }
      const directReferrerVendor = hasReferrerByVendor[suborder.vendorId.toString()] || null;
      const hasReferrer = Boolean(directReferrerVendor);

      let suborderPlatformFee = 0;
      let suborderRemaining = 0;
      let suborderProductCommission = 0;
      let suborderCommission = 0;
      let suborderReferralCommission = 0;
      let suborderVendorShare = 0;
      let suborderGross = 0;
      let suborderUnits = 0;

      // Read exact order item breakdowns belonging to this vendor
      order.items?.forEach((item) => {
        if (item.vendorId && item.vendorId.toString() === suborder.vendorId.toString()) {
          const lineAmt = Number(item.lineTotal ?? (Number(item.unitPrice ?? item.price ?? 0) * (Number(item.quantity) || 1))) || 0;
          const pf = Number(item.platformFeeAmount || 0);
          const rem = Number(item.remainingAfterPlatformFee || moneyUtils.subtractMoney(lineAmt, pf));
          const pc = Number(item.productCommissionAmount || 0);
          const totComm = Number(item.platformCommission || moneyUtils.addMoney(pf, pc));
          const vShare = Number(item.vendorShare || moneyUtils.subtractMoney(lineAmt, totComm));
          const refComm = Number(item.referralCommission || 0);

          item.paymentStatus = order.paymentStatus || 'PENDING';
          item.deliveryStatus = order.orderStatus || 'PENDING';
          if (!item.settlementStatus) {
            item.settlementStatus = 'PENDING_DELIVERY';
          }
          if (hasReferrer && !item.referralSettlementStatus) {
            item.referralSettlementStatus = 'PENDING_DELIVERY';
          }

          suborderPlatformFee = moneyUtils.addMoney(suborderPlatformFee, pf);
          suborderRemaining = moneyUtils.addMoney(suborderRemaining, rem);
          suborderProductCommission = moneyUtils.addMoney(suborderProductCommission, pc);
          suborderCommission = moneyUtils.addMoney(suborderCommission, totComm);
          suborderReferralCommission = moneyUtils.addMoney(suborderReferralCommission, refComm);
          suborderVendorShare = moneyUtils.addMoney(suborderVendorShare, vShare);
          suborderGross = moneyUtils.addMoney(suborderGross, lineAmt);
          suborderUnits += (item.quantity || 1);
          orderUpdated = true;
        }
      });

      const orderSummary = order.commissionSummary || {};
      const eligibleUnits = suborderUnits || suborder.items?.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0) || 1;
      const grossAmount = suborderGross || suborder.subtotal || suborder.itemsSubtotal || 0;
      const fallbackCalc = this.calculateTwoStage(grossAmount, eligibleUnits, hasReferrer);
      const hasSavedZeroFee = Boolean(suborderCommission > 0 && suborderPlatformFee === 0 && (suborder.platformFeeRate === 0 || suborder.platformFeeRate === undefined));

      const platformFeeRate = 0;
      const platformFeeAmount = 0;
      const remainingAfterPlatformFee = grossAmount;
      const productCommissionRate = hasSavedZeroFee ? (orderSummary.productCommissionRate || fallbackCalc.productCommissionRate) : fallbackCalc.productCommissionRate;
      const productCommissionAmount = hasSavedZeroFee ? suborderProductCommission : fallbackCalc.productCommissionAmount;
      const platformCommission = hasSavedZeroFee ? suborderCommission : fallbackCalc.totalSuperAdminCommission;
      const commissionRate = platformFeeRate + productCommissionRate;
      const referralCommission = hasSavedZeroFee ? suborderReferralCommission : fallbackCalc.referralCommission;
      const vendorShare = hasSavedZeroFee ? suborderVendorShare : fallbackCalc.sellerNetEarnings;

      suborder.platformFeeRate = platformFeeRate;
      suborder.platformFeeAmount = platformFeeAmount;
      suborder.remainingAfterPlatformFee = remainingAfterPlatformFee;
      suborder.productCommissionRate = productCommissionRate;
      suborder.productCommissionAmount = productCommissionAmount;
      suborder.platformCommission = platformCommission;
      suborder.referrerVendorId = directReferrerVendor ? directReferrerVendor._id : null;
      suborder.referralCommissionRate = hasReferrer ? 3 : 0;
      suborder.referralCommission = referralCommission;
      suborder.referralSettlementStatus = hasReferrer ? 'PENDING_DELIVERY' : 'NONE';
      suborder.vendorEarning = vendorShare;
      suborder.commissionRate = commissionRate;
      suborder.eligibleItemCount = eligibleUnits;
      if (!suborder.settlementStatus) {
        suborder.settlementStatus = 'PENDING_DELIVERY';
      }
      await suborder.save(opts);

      // Create or update VendorSettlement in PENDING_DELIVERY status (15-day period starts on delivery)
      let settlementQuery = VendorSettlement.findOne({ suborderId: suborder._id });
      if (session) settlementQuery = settlementQuery.session(session);
      let settlement = await settlementQuery;

      const defaultHoldDate = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);

      if (!settlement) {
        await VendorSettlement.create(
          [
            {
              vendorId: suborder.vendorId,
              suborderId: suborder._id,
              grossAmount,
              orderValue: grossAmount,
              eligibleItemCount: eligibleUnits,
              commissionRate,
              platformFeeRate,
              platformFeeAmount,
              remainingAfterPlatformFee,
              productCommissionRate,
              productCommissionAmount,
              commissionAmount: platformCommission,
              vendorPayoutAmount: vendorShare,
              platformCommission,
              networkCommission: 0,
              otherDeductions: referralCommission,
              netPayable: vendorShare,
              status: 'PENDING_DELIVERY',
              settlementStatus: 'PENDING_DELIVERY',
              eligibleAt: defaultHoldDate,
            },
          ],
          opts
        );
      } else {
        settlement.grossAmount = grossAmount;
        settlement.orderValue = grossAmount;
        settlement.eligibleItemCount = eligibleUnits;
        settlement.commissionRate = commissionRate;
        settlement.platformFeeRate = platformFeeRate;
        settlement.platformFeeAmount = platformFeeAmount;
        settlement.remainingAfterPlatformFee = remainingAfterPlatformFee;
        settlement.productCommissionRate = productCommissionRate;
        settlement.productCommissionAmount = productCommissionAmount;
        settlement.commissionAmount = platformCommission;
        settlement.vendorPayoutAmount = vendorShare;
        settlement.platformCommission = platformCommission;
        settlement.otherDeductions = referralCommission;
        settlement.netPayable = vendorShare;
        await settlement.save(opts);
      }

      // Record 3% Direct Vendor Referral Commission separately
      if (hasReferrer && referralCommission > 0) {
        let refCommQuery = VendorReferralCommission.findOne({
          orderId: order._id,
          suborderId: suborder._id,
          sellingVendorId: suborder.vendorId,
          referrerVendorId: directReferrerVendor._id,
        });
        if (session) refCommQuery = refCommQuery.session(session);
        let refComm = await refCommQuery;

        const isPaid = order.paymentStatus === 'PAID';

        if (!refComm) {
          await VendorReferralCommission.create(
            [
              {
                orderId: order._id,
                suborderId: suborder._id,
                sellingVendorId: suborder.vendorId,
                referrerVendorId: directReferrerVendor._id,
                referrerUserId: directReferrerVendor.userId,
                sellingUserId: suborder.userId || order.userId,
                eligibleSaleAmount: grossAmount,
                commissionRate: 3,
                commissionAmount: referralCommission,
                paymentVerificationStatus: isPaid ? 'VERIFIED' : 'PENDING',
                commissionStatus: 'PENDING_DELIVERY',
                settlementStatus: 'PENDING_DELIVERY',
                eligibleAt: defaultHoldDate,
              },
            ],
            opts
          );
        } else {
          refComm.eligibleSaleAmount = grossAmount;
          refComm.commissionAmount = referralCommission;
          if (isPaid) refComm.paymentVerificationStatus = 'VERIFIED';
          await refComm.save(opts);
        }

        // Commission record for Admin tracking
        let existingRefCommQuery = Commission.findOne({
          orderId: order._id,
          suborderId: suborder._id,
          type: 'VENDOR_DIRECT_REFERRAL_COMMISSION',
          recipientUserId: directReferrerVendor.userId,
        });
        if (session) existingRefCommQuery = existingRefCommQuery.session(session);
        let existingRefCommission = await existingRefCommQuery;

        if (!existingRefCommission) {
          await Commission.create(
            [
              {
                orderId: order._id,
                suborderId: suborder._id,
                type: 'VENDOR_DIRECT_REFERRAL_COMMISSION',
                recipientUserId: directReferrerVendor.userId,
                vendorId: directReferrerVendor._id,
                orderAmount: grossAmount,
                commissionPercentage: 3,
                commissionAmount: referralCommission,
                status: 'PENDING',
              },
            ],
            opts
          );
        } else {
          existingRefCommission.orderAmount = grossAmount;
          existingRefCommission.commissionPercentage = 3;
          existingRefCommission.commissionAmount = referralCommission;
          await existingRefCommission.save(opts);
        }
      }

      // Create or update Commission record for Admin tracking
      if (adminUserId && platformCommission > 0) {
        let existingCommQuery = Commission.findOne({
          orderId: order._id,
          suborderId: suborder._id,
          type: 'PLATFORM_COMMISSION',
        });
        if (session) existingCommQuery = existingCommQuery.session(session);
        const existingCommission = await existingCommQuery;

        if (!existingCommission) {
          await Commission.create(
            [
            {
              orderId: order._id,
              suborderId: suborder._id,
              type: 'PLATFORM_COMMISSION',
              recipientUserId: adminUserId,
              vendorId: suborder.vendorId,
              orderAmount: grossAmount,
              totalProductsCount: eligibleUnits,
              platformFeeRate,
              platformFeeAmount,
              remainingAfterPlatformFee,
              productCommissionRate,
              productCommissionAmount,
              sellerNetEarnings: vendorShare,
              commissionPercentage: commissionRate,
              commissionAmount: platformCommission,
              status: 'PENDING',
            },
          ],
          opts
        );
      } else {
        existingCommission.orderAmount = grossAmount;
        existingCommission.totalProductsCount = eligibleUnits;
        existingCommission.platformFeeRate = platformFeeRate;
        existingCommission.platformFeeAmount = platformFeeAmount;
        existingCommission.remainingAfterPlatformFee = remainingAfterPlatformFee;
        existingCommission.productCommissionRate = productCommissionRate;
        existingCommission.productCommissionAmount = productCommissionAmount;
        existingCommission.sellerNetEarnings = vendorShare;
        existingCommission.commissionPercentage = commissionRate;
        existingCommission.commissionAmount = platformCommission;
        await existingCommission.save(opts);
      }
      }
    }

    if (orderUpdated) {
      await order.save(opts);
    }
  },

  /**
   * Called when order delivery is confirmed (status === 'DELIVERED').
   * Idempotently releases commission as earned and vendor share as eligible for settlement!
   */
  async onOrderDelivered(orderOrSuborderId, sessionArg = null) {
    const session = sessionArg && typeof sessionArg.inTransaction === 'function' ? sessionArg : null;
    const opts = session ? { session } : {};

    let order = await Order.findById(orderOrSuborderId);
    let suborders = [];

    if (order) {
      suborders = await VendorOrder.find({ parentOrderId: order._id });
    } else {
      const suborder = await VendorOrder.findById(orderOrSuborderId);
      if (suborder) {
        order = await Order.findById(suborder.parentOrderId);
        suborders = [suborder];
      }
    }

    if (!order) return;

    // For COD orders, successful delivery completes payment collection
    if (order.paymentMethod === 'COD' && order.paymentStatus !== 'PAID') {
      order.paymentStatus = 'PAID';
      await order.save(opts);
    }

    // Verify payment qualification (Paid or Confirmed COD)
    const isPaid = order.paymentStatus === 'PAID' || order.paymentMethod === 'COD';
    if (!isPaid) return;

    const deliveryTimestamp = new Date();
    // 15-day holding period strictly starts from verified delivery for automatic direct payouts
    const FIFTEEN_DAYS_MS = 15 * 24 * 60 * 60 * 1000;
    const settlementEligibleAt = new Date(deliveryTimestamp.getTime() + FIFTEEN_DAYS_MS);

    // 1. Update Order line items
    let orderChanged = false;
    order.items?.forEach((item) => {
      const isItemInSuborders = suborders.some(so => so.items.some(si => si.productId?.toString() === item.productId?.toString() || si._id?.toString() === item._id?.toString()));
      if (item.vendorId && (item.settlementStatus === 'PENDING_DELIVERY' || !item.settlementStatus) && isItemInSuborders) {
        item.settlementStatus = 'ELIGIBLE';
        item.deliveredAt = deliveryTimestamp;
        item.settlementDueDate = settlementEligibleAt;
        item.deliveryStatus = 'DELIVERED';
        if (item.referrerVendorId) {
          item.referralSettlementStatus = 'ELIGIBLE';
        }
        orderChanged = true;
      }
    });
    if (orderChanged) {
      await order.save(opts);
    }

    // 2. Update Suborders & Vendor Settlements
    for (const suborder of suborders) {
      if (!suborder.vendorId || suborder.sourceType === 'SUPER_ADMIN') {
        suborder.status = 'DELIVERED';
        suborder.deliveredAt = suborder.deliveredAt || deliveryTimestamp;
        suborder.settlementStatus = 'ELIGIBLE';
        await suborder.save(opts);
        continue;
      }
      const directReferrerVendor = await this.getDirectReferrerVendor(suborder.vendorId, session);
      const hasReferrer = Boolean(directReferrerVendor);

      const eligibleUnits = suborder.eligibleItemCount || suborder.items?.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0) || 1;
      const grossAmount = suborder.subtotal || suborder.itemsSubtotal || 0;
      const hasSavedSuborder = Boolean(
        suborder.platformCommission > 0 &&
        suborder.productCommissionAmount !== undefined &&
        Number(suborder.platformFeeRate || 0) === 0 &&
        Number(suborder.platformFeeAmount || 0) === 0
      );
      const calcFallback = this.calculateTwoStage(grossAmount, eligibleUnits, hasReferrer);

      const platformFeeRate = 0;
      const platformFeeAmount = 0;
      const remainingAfterPlatformFee = grossAmount;
      const productCommissionRate = hasSavedSuborder ? suborder.productCommissionRate : calcFallback.productCommissionRate;
      const productCommissionAmount = hasSavedSuborder ? suborder.productCommissionAmount : calcFallback.productCommissionAmount;
      const platformCommission = hasSavedSuborder ? suborder.platformCommission : calcFallback.totalSuperAdminCommission;
      const commissionRate = hasSavedSuborder ? suborder.commissionRate : calcFallback.commissionRate;
      const referralRate = hasReferrer ? 3 : 0;
      const referralCommission = hasSavedSuborder ? (suborder.referralCommission || 0) : calcFallback.referralCommission;
      const vendorShare = hasSavedSuborder ? suborder.vendorEarning : calcFallback.sellerNetEarnings;

      // Idempotency check: only transition if PENDING_DELIVERY or ON_HOLD
      if (['PENDING_DELIVERY', 'ON_HOLD', 'CONFIRMED', 'PROCESSING'].includes(suborder.settlementStatus) || !suborder.settlementStatus) {
        suborder.status = 'DELIVERED';
        suborder.settlementStatus = 'ELIGIBLE';
        suborder.deliveredAt = deliveryTimestamp;
        suborder.commissionRate = commissionRate;
        suborder.platformFeeRate = platformFeeRate;
        suborder.platformFeeAmount = platformFeeAmount;
        suborder.remainingAfterPlatformFee = remainingAfterPlatformFee;
        suborder.productCommissionRate = productCommissionRate;
        suborder.productCommissionAmount = productCommissionAmount;
        suborder.eligibleItemCount = eligibleUnits;
        suborder.platformCommission = platformCommission;
        suborder.referrerVendorId = directReferrerVendor ? directReferrerVendor._id : null;
        suborder.referralCommissionRate = referralRate;
        suborder.referralCommission = referralCommission;
        suborder.referralSettlementStatus = hasReferrer ? 'ELIGIBLE' : 'NONE';
        suborder.vendorEarning = vendorShare;
        await suborder.save(opts);
      }

      // Update or create VendorSettlement
      let settlementQuery = VendorSettlement.findOne({ suborderId: suborder._id });
      if (session) settlementQuery = settlementQuery.session(session);
      let settlement = await settlementQuery;

      if (settlement) {
        if (['PENDING_DELIVERY', 'ON_HOLD', 'CONFIRMED', 'PROCESSING'].includes(settlement.status) || !settlement.status) {
          settlement.status = 'ELIGIBLE';
          settlement.settlementStatus = 'ELIGIBLE';
          settlement.eligibleAt = settlementEligibleAt; // 15-day holding period starting from verified delivery!
        }
        settlement.grossAmount = grossAmount;
        settlement.orderValue = grossAmount;
        settlement.eligibleItemCount = eligibleUnits;
        settlement.commissionRate = commissionRate;
        settlement.commissionAmount = platformCommission;
        settlement.vendorPayoutAmount = vendorShare;
        settlement.platformCommission = platformCommission;
        settlement.otherDeductions = referralCommission;
        settlement.netPayable = vendorShare;
        await settlement.save(opts);
      } else {
        await VendorSettlement.create(
          [
            {
              vendorId: suborder.vendorId,
              suborderId: suborder._id,
              grossAmount,
              orderValue: grossAmount,
              eligibleItemCount: eligibleUnits,
              commissionRate,
              commissionAmount: platformCommission,
              vendorPayoutAmount: vendorShare,
              platformCommission,
              networkCommission: 0,
              otherDeductions: referralCommission,
              netPayable: vendorShare,
              status: 'ELIGIBLE',
              settlementStatus: 'ELIGIBLE',
              eligibleAt: settlementEligibleAt,
            },
          ],
          opts
        );
      }

      // Update VendorReferralCommission and credit referrer vendor
      if (hasReferrer && referralCommission > 0) {
        let refComm = await VendorReferralCommission.findOne({
          suborderId: suborder._id,
          referrerVendorId: directReferrerVendor._id,
        });

        if (refComm) {
          refComm.paymentVerificationStatus = 'VERIFIED';
          refComm.commissionStatus = 'EARNED';
          refComm.settlementStatus = 'ELIGIBLE';
          refComm.deliveredAt = deliveryTimestamp;
          refComm.eligibleAt = settlementEligibleAt; // 15-day holding period starting from verified delivery!
          await refComm.save(opts);
        } else {
          await VendorReferralCommission.create(
            [
              {
                orderId: order._id,
                suborderId: suborder._id,
                sellingVendorId: suborder.vendorId,
                referrerVendorId: directReferrerVendor._id,
                referrerUserId: directReferrerVendor.userId,
                sellingUserId: suborder.userId || order.userId,
                eligibleSaleAmount: grossAmount,
                commissionRate: 3,
                commissionAmount: referralCommission,
                paymentVerificationStatus: 'VERIFIED',
                commissionStatus: 'EARNED',
                settlementStatus: 'ELIGIBLE',
                deliveredAt: deliveryTimestamp,
                eligibleAt: settlementEligibleAt,
              },
            ],
            opts
          );
        }

        // Credit direct referrer vendor's balance and add to VendorLedger
        let refVendorQuery = Vendor.findById(directReferrerVendor._id);
        if (session) refVendorQuery = refVendorQuery.session(session);
        const refVendor = await refVendorQuery;

        if (refVendor) {
          let existingRefLedger = await VendorLedger.findOne({
            suborderId: suborder._id,
            transactionType: 'VENDOR_REFERRAL_COMMISSION_EARNED',
          });

          if (!existingRefLedger) {
            const updatedRefVendor = await Vendor.findOneAndUpdate(
              { _id: refVendor._id },
              { $inc: { balance: Number(referralCommission) || 0 } },
              { ...opts, new: true }
            );
            const newRefBalance = Math.round(((updatedRefVendor?.balance || 0)) * 100) / 100;

            await VendorLedger.create(
              [
                {
                  vendorId: refVendor._id,
                  orderId: order._id,
                  suborderId: suborder._id,
                  transactionType: 'VENDOR_REFERRAL_COMMISSION_EARNED',
                  credit: referralCommission,
                  debit: 0,
                  balanceSnapshot: newRefBalance,
                  description: `3% Direct Vendor Referral Commission earned on delivered order ${order.orderNumber} (Referred Vendor: ${suborder.vendorNameSnapshot}, Gross ₹${grossAmount})`,
                },
              ],
              opts
            );
          }
        }

        // Update Commission record to PAID/EARNED
        await Commission.updateMany(
          { suborderId: suborder._id, type: 'VENDOR_DIRECT_REFERRAL_COMMISSION' },
          { $set: { status: 'PAID', commissionPercentage: 3, commissionAmount: referralCommission } },
          opts
        );
      }

      // Credit selling vendor payable balance upon delivery
      let vendorQuery = Vendor.findById(suborder.vendorId);
      if (session) vendorQuery = vendorQuery.session(session);
      const vendor = await vendorQuery;

      if (vendor) {
        // Check if ledger entry already exists to avoid duplicate credit
        let existingLedger = await VendorLedger.findOne({
          suborderId: suborder._id,
          transactionType: 'SALE_EARNED',
        });

        if (!existingLedger) {
          const updatedVendor = await Vendor.findOneAndUpdate(
            { _id: vendor._id },
            {
              $inc: {
                balance: Number(vendorShare) || 0,
                totalSales: Number(grossAmount) || 0,
              },
            },
            { ...opts, new: true }
          );
          const newBalance = Math.round(((updatedVendor?.balance || 0)) * 100) / 100;

          await VendorLedger.create(
            [
              {
                vendorId: vendor._id,
                orderId: order._id,
                suborderId: suborder._id,
                transactionType: 'SALE_EARNED',
                credit: vendorShare,
                debit: 0,
                balanceSnapshot: newBalance,
                description: `Delivered sales earnings for order ${order.orderNumber} (Gross ₹${grossAmount} less ${commissionRate}% platform fee ₹${platformCommission}${hasReferrer ? ' and 3% referral fee ₹' + referralCommission : ''})`,
              },
            ],
            opts
          );
        }
      }

      // Update Commission record to PAID/EARNED
      await Commission.updateMany(
        { suborderId: suborder._id, type: 'PLATFORM_COMMISSION' },
        { $set: { status: 'PAID', commissionPercentage: commissionRate, commissionAmount: platformCommission } },
        opts
      );

      // Record earned commission in PlatformLedger idempotently
      if (platformCommission > 0) {
        const existingPlatformLedger = await PlatformLedger.findOne({
          sourceEntityId: order._id.toString(),
          'metadata.suborderId': suborder._id,
          type: 'ORDER_COMMISSION',
        });

        if (!existingPlatformLedger) {
          const latestPlatformRecord = await PlatformLedger.findOne().sort({ createdAt: -1 });
          const currentPlatformBalance = latestPlatformRecord?.balanceSnapshot || 0;
          const nextPlatformBalance = moneyUtils.addMoney(currentPlatformBalance, platformCommission);

          await PlatformLedger.create(
            [
              {
                transactionId: `PL-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
                type: 'ORDER_COMMISSION',
                sourceEntityType: 'ORDER',
                sourceEntityId: order._id.toString(),
                credit: platformCommission,
                debit: 0,
                balanceSnapshot: nextPlatformBalance,
                description: `${commissionRate}% Platform Commission earned on delivered order ${order.orderNumber} (${eligibleUnits} unit${eligibleUnits > 1 ? 's' : ''}, Vendor: ${suborder.vendorNameSnapshot})`,
                metadata: {
                  orderId: order._id,
                  vendorId: suborder.vendorId,
                  suborderId: suborder._id,
                  grossAmount,
                  eligibleUnits,
                  commissionRate,
                },
              },
            ],
            opts
          );
        }
      }
    }
  },

  /**
   * Distributes sales earnings to the concerned vendor and platform commission to Super Admin immediately upon payment.
   */
  async creditOrderEarningsImmediately(orderId, sessionArg = null) {
    let session = sessionArg;
    const isMock = session && typeof session.commitTransaction === 'function' && !session.id;
    if (isMock) session = null;
    const opts = session ? { session } : {};

    let orderQuery = Order.findById(orderId);
    if (session) orderQuery = orderQuery.session(session);
    const order = await orderQuery;
    if (!order) return;

    let subordersQuery = VendorOrder.find({ parentOrderId: order._id });
    if (session) subordersQuery = subordersQuery.session(session);
    const suborders = await subordersQuery;

    for (const suborder of suborders) {
      if (!suborder.vendorId || suborder.sourceType === 'SUPER_ADMIN') {
        continue;
      }
      const directReferrerVendor = await this.getDirectReferrerVendor(suborder.vendorId, session);
      const hasReferrer = Boolean(directReferrerVendor);

      const eligibleUnits = suborder.eligibleItemCount || suborder.items?.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0) || 1;
      const grossAmount = suborder.subtotal || suborder.itemsSubtotal || 0;
      const hasSavedSuborder = Boolean(
        suborder.platformCommission > 0 &&
        suborder.productCommissionAmount !== undefined &&
        Number(suborder.platformFeeRate || 0) === 0 &&
        Number(suborder.platformFeeAmount || 0) === 0
      );
      const calcFallback = this.calculateTwoStage(grossAmount, eligibleUnits, hasReferrer);

      const commissionRate = hasSavedSuborder ? suborder.commissionRate : calcFallback.commissionRate;
      const platformCommission = hasSavedSuborder ? suborder.platformCommission : calcFallback.totalSuperAdminCommission;
      const referralRate = hasReferrer ? 3 : 0;
      const referralCommission = hasSavedSuborder ? (suborder.referralCommission || 0) : calcFallback.referralCommission;
      const vendorShare = hasSavedSuborder ? suborder.vendorEarning : calcFallback.sellerNetEarnings;

      // 1. Update Suborder status
      suborder.platformCommission = platformCommission;
      suborder.referrerVendorId = directReferrerVendor ? directReferrerVendor._id : null;
      suborder.referralCommissionRate = referralRate;
      suborder.referralCommission = referralCommission;
      suborder.referralSettlementStatus = hasReferrer ? 'PAID' : 'NONE';
      suborder.vendorEarning = vendorShare;
      suborder.commissionRate = commissionRate;
      suborder.settlementStatus = 'PAID';
      suborder.settlementPaidAt = new Date();
      await suborder.save(opts);

      // 2. Update VendorSettlement record
      let settlementQuery = VendorSettlement.findOne({ suborderId: suborder._id });
      if (session) settlementQuery = settlementQuery.session(session);
      let settlement = await settlementQuery;

      if (!settlement) {
        await VendorSettlement.create(
          [
            {
              vendorId: suborder.vendorId,
              suborderId: suborder._id,
              grossAmount,
              orderValue: grossAmount,
              eligibleItemCount: eligibleUnits,
              commissionRate,
              commissionAmount: platformCommission,
              vendorPayoutAmount: vendorShare,
              platformCommission,
              networkCommission: 0,
              otherDeductions: referralCommission,
              netPayable: vendorShare,
              status: 'PAID',
              settlementStatus: 'PAID',
              eligibleAt: new Date(),
            },
          ],
          opts
        );
      } else {
        settlement.grossAmount = grossAmount;
        settlement.orderValue = grossAmount;
        settlement.eligibleItemCount = eligibleUnits;
        settlement.commissionRate = commissionRate;
        settlement.commissionAmount = platformCommission;
        settlement.vendorPayoutAmount = vendorShare;
        settlement.platformCommission = platformCommission;
        settlement.otherDeductions = referralCommission;
        settlement.netPayable = vendorShare;
        settlement.status = 'PAID';
        settlement.settlementStatus = 'PAID';
        settlement.eligibleAt = new Date();
        settlement.paidAt = settlement.paidAt || new Date();
        if (!settlement.payoutReference) {
          settlement.payoutReference = `SETTLE-${suborder.subOrderNumber || suborder._id.toString().slice(-6)}`;
        }
        await settlement.save(opts);
      }

      // 2b. Sync item settlementStatus on parent order
      if (order && Array.isArray(order.items)) {
        let orderChanged = false;
        order.items.forEach((it) => {
          if (it.vendorId && it.vendorId.toString() === suborder.vendorId.toString()) {
            it.settlementStatus = 'PAID';
            it.platformCommission = platformCommission;
            it.vendorShare = vendorShare;
            orderChanged = true;
          }
        });
        if (orderChanged && typeof order.save === 'function') {
          await order.save(opts);
        }
      }

      // 3. Immediately credit selling vendor payable balance
      let vendorQuery = Vendor.findById(suborder.vendorId);
      if (session) vendorQuery = vendorQuery.session(session);
      const vendor = await vendorQuery;

      if (vendor) {
        let existingLedger = await VendorLedger.findOne({
          suborderId: suborder._id,
          transactionType: 'SALE_EARNED',
        });

        if (!existingLedger) {
          const updatedVendor = await Vendor.findOneAndUpdate(
            { _id: vendor._id },
            {
              $inc: {
                balance: Number(vendorShare) || 0,
                totalSales: Number(grossAmount) || 0,
              },
            },
            { ...opts, new: true }
          );
          const newBalance = Math.round(((updatedVendor?.balance || 0)) * 100) / 100;

          await VendorLedger.create(
            [
              {
                vendorId: vendor._id,
                orderId: order._id,
                suborderId: suborder._id,
                transactionType: 'SALE_EARNED',
                credit: vendorShare,
                debit: 0,
                balanceSnapshot: newBalance,
                description: `Immediate sales earnings for order ${order.orderNumber} (Gross ₹${grossAmount} less ${commissionRate}% platform fee ₹${platformCommission}${hasReferrer ? ' and ' + referralRate + '% referral fee ₹' + referralCommission : ''})`,
              },
            ],
            opts
          );
        }
      }

      // 4. Immediately credit direct referrer vendor 3% commission if applicable
      if (hasReferrer && referralCommission > 0 && directReferrerVendor) {
        let refComm = await VendorReferralCommission.findOne({
          suborderId: suborder._id,
          referrerVendorId: directReferrerVendor._id,
        });

        if (refComm) {
          refComm.paymentVerificationStatus = 'VERIFIED';
          refComm.commissionStatus = 'EARNED';
          refComm.settlementStatus = 'PAID';
          refComm.eligibleAt = new Date();
          await refComm.save(opts);
        } else {
          await VendorReferralCommission.create(
            [
              {
                orderId: order._id,
                suborderId: suborder._id,
                sellingVendorId: suborder.vendorId,
                referrerVendorId: directReferrerVendor._id,
                referrerUserId: directReferrerVendor.userId,
                sellingUserId: suborder.userId || order.userId,
                eligibleSaleAmount: grossAmount,
                commissionRate: referralRate,
                commissionAmount: referralCommission,
                paymentVerificationStatus: 'VERIFIED',
                commissionStatus: 'EARNED',
                settlementStatus: 'PAID',
                deliveredAt: new Date(),
                eligibleAt: new Date(),
              },
            ],
            opts
          );
        }

        let refVendorQuery = Vendor.findById(directReferrerVendor._id);
        if (session) refVendorQuery = refVendorQuery.session(session);
        const refVendor = await refVendorQuery;

        if (refVendor) {
          let existingRefLedger = await VendorLedger.findOne({
            suborderId: suborder._id,
            transactionType: 'VENDOR_REFERRAL_COMMISSION_EARNED',
          });

          if (!existingRefLedger) {
            const updatedRefVendor = await Vendor.findOneAndUpdate(
              { _id: refVendor._id },
              { $inc: { balance: Number(referralCommission) || 0 } },
              { ...opts, new: true }
            );
            const newRefBalance = Math.round(((updatedRefVendor?.balance || 0)) * 100) / 100;

            await VendorLedger.create(
              [
                {
                  vendorId: refVendor._id,
                  orderId: order._id,
                  suborderId: suborder._id,
                  transactionType: 'VENDOR_REFERRAL_COMMISSION_EARNED',
                  credit: referralCommission,
                  debit: 0,
                  balanceSnapshot: newRefBalance,
                  description: `3% Direct Vendor Referral Commission for order ${order.orderNumber} (Referred Vendor: ${suborder.vendorNameSnapshot}, Gross ₹${grossAmount})`,
                },
              ],
              opts
            );
          }
        }

        await Commission.updateMany(
          { suborderId: suborder._id, type: 'VENDOR_DIRECT_REFERRAL_COMMISSION' },
          { $set: { status: 'PAID', commissionPercentage: 3, commissionAmount: referralCommission } },
          opts
        );
      }

      // 5. Update Commission record for Super Admin platform fee to PAID
      await Commission.updateMany(
        { suborderId: suborder._id, type: 'PLATFORM_COMMISSION' },
        { $set: { status: 'PAID', commissionPercentage: commissionRate, commissionAmount: platformCommission } },
        opts
      );

      // 6. Record Super Admin platform fee in PlatformLedger
      if (platformCommission > 0) {
        const existingPlatformLedger = await PlatformLedger.findOne({
          sourceEntityId: order._id.toString(),
          'metadata.suborderId': suborder._id,
          type: 'ORDER_COMMISSION',
        });

        if (!existingPlatformLedger) {
          const latestPlatformRecord = await PlatformLedger.findOne().sort({ createdAt: -1 });
          const currentPlatformBalance = latestPlatformRecord?.balanceSnapshot || 0;
          const nextPlatformBalance = moneyUtils.addMoney(currentPlatformBalance, platformCommission);

          await PlatformLedger.create(
            [
              {
                transactionId: `PL-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
                type: 'ORDER_COMMISSION',
                sourceEntityType: 'ORDER',
                sourceEntityId: order._id.toString(),
                credit: platformCommission,
                debit: 0,
                balanceSnapshot: nextPlatformBalance,
                description: `${commissionRate}% Platform Commission earned on order ${order.orderNumber} (${eligibleUnits} unit${eligibleUnits > 1 ? 's' : ''}, Vendor: ${suborder.vendorNameSnapshot})`,
                metadata: {
                  orderId: order._id,
                  vendorId: suborder.vendorId,
                  suborderId: suborder._id,
                  grossAmount,
                  eligibleUnits,
                  commissionRate,
                },
              },
            ],
            opts
          );
        }
      }
    }
  },

  /**
   * Called when order is cancelled.
   * Reverses settlement and commissions.
   */
  async onOrderCancelled(orderId, sessionArg = null) {
    const session = sessionArg && typeof sessionArg.inTransaction === 'function' ? sessionArg : null;
    const opts = session ? { session } : {};

    let orderQuery = Order.findById(orderId);
    if (session) orderQuery = orderQuery.session(session);
    const order = await orderQuery;
    if (!order) return;

    order.items?.forEach((item) => {
      if (item.vendorId) {
        item.settlementStatus = 'CANCELLED';
        if (item.referrerVendorId) {
          item.referralSettlementStatus = 'CANCELLED';
        }
      }
    });
    await order.save(opts);

    const suborders = await VendorOrder.find({ parentOrderId: orderId });
    for (const suborder of suborders) {
      suborder.status = 'CANCELLED';
      suborder.settlementStatus = 'CANCELLED';
      if (!suborder.vendorId || suborder.sourceType === 'SUPER_ADMIN') {
        await suborder.save(opts);
        continue;
      }
      if (suborder.referrerVendorId) {
        suborder.referralSettlementStatus = 'CANCELLED';
      }
      await suborder.save(opts);

      await VendorSettlement.updateMany(
        { suborderId: suborder._id },
        { $set: { status: 'REVERSED', settlementStatus: 'REVERSED', notes: 'Order cancelled before settlement' } },
        opts
      );

      // Cancel referral commissions
      if (suborder.referrerVendorId) {
        let refComm = await VendorReferralCommission.findOne({
          suborderId: suborder._id,
          referrerVendorId: suborder.referrerVendorId,
        });

        if (refComm) {
          if (refComm.settlementStatus === 'PAID') {
            const updatedRefVendor = await Vendor.findOneAndUpdate(
              { _id: suborder.referrerVendorId },
              [{ $set: { balance: { $max: [0, { $subtract: [{ $ifNull: ['$balance', 0] }, Number(refComm.commissionAmount) || 0] }] } } }],
              { ...opts, new: true }
            );
            if (updatedRefVendor) {
              const newBal = Math.round(((updatedRefVendor.balance || 0)) * 100) / 100;

              await VendorLedger.create(
                [
                  {
                    vendorId: updatedRefVendor._id,
                    orderId: order._id,
                    suborderId: suborder._id,
                    transactionType: 'REFUND_REVERSAL',
                    credit: 0,
                    debit: refComm.commissionAmount,
                    balanceSnapshot: newBal,
                    description: `Referral commission reversed due to cancelled order ${order.orderNumber} (₹${refComm.commissionAmount})`,
                  },
                ],
                opts
              );
            }
          }
          refComm.commissionStatus = 'CANCELLED';
          refComm.settlementStatus = 'CANCELLED';
          await refComm.save(opts);
        }
      }

      await Commission.updateMany(
        { suborderId: suborder._id },
        { $set: { status: 'CANCELLED' } },
        opts
      );
    }
  },

  /**
   * Process settlement payout to selling vendor (Super Admin marks settlement as PAID).
   */
  async processVendorPayout(settlementId, { payoutReference, notes, processedBy }) {
    const settlement = await VendorSettlement.findById(settlementId).populate('vendorId');
    if (!settlement) {
      throw new Error('Settlement record not found');
    }

    if (settlement.status === 'PAID') {
      throw new Error('Settlement has already been paid out');
    }

    // 1. Verify 15-day holding period has elapsed
    const now = new Date();
    if (settlement.eligibleAt && new Date(settlement.eligibleAt) > now) {
      throw new Error(`Vendor payout is scheduled in the 15-day holding period until ${new Date(settlement.eligibleAt).toISOString()}`);
    }

    // 2. Verify no hold, cancellation, dispute, or reversal prevents payout
    if (['CANCELLED', 'REVERSED', 'ON_HOLD', 'BLOCKED', 'FAILED'].includes(settlement.status)) {
      throw new Error(`Cannot release settlement in status: ${settlement.status}`);
    }

    // 3. Verify suborder and parent order status
    const suborder = await VendorOrder.findById(settlement.suborderId);
    if (suborder) {
      if (['CANCELLED', 'RETURNED', 'REFUNDED'].includes(suborder.status)) {
        throw new Error(`Cannot release payout: suborder is ${suborder.status}`);
      }
      const order = await Order.findById(suborder.parentOrderId);
      if (order) {
        if (['CANCELLED', 'REFUNDED'].includes(order.orderStatus) || order.paymentStatus === 'REFUNDED') {
          throw new Error('Cannot release payout: parent order is cancelled or refunded');
        }
        if (order.paymentStatus !== 'PAID' && order.paymentMethod !== 'COD') {
          throw new Error('Cannot release payout: customer payment is not verified');
        }
      }
    }

    const ref = payoutReference || `PAY-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const paidTimestamp = new Date();

    settlement.status = 'PAID';
    settlement.settlementStatus = 'PAID';
    settlement.paidAt = paidTimestamp;
    settlement.payoutReference = ref;
    if (notes) settlement.notes = notes;
    await settlement.save();

    // Update VendorOrder
    await VendorOrder.findByIdAndUpdate(settlement.suborderId, {
      settlementStatus: 'PAID',
      settlementPaidAt: paidTimestamp,
      payoutReference: ref,
    });

    // Update Order line items
    if (settlement.suborderId) {
      const suborder = await VendorOrder.findById(settlement.suborderId);
      if (suborder?.parentOrderId) {
        await Order.updateOne(
          { _id: suborder.parentOrderId, 'items.vendorId': settlement.vendorId._id },
          {
            $set: {
              'items.$[elem].settlementStatus': 'PAID',
              'items.$[elem].settlementPaidAt': paidTimestamp,
              'items.$[elem].payoutReference': ref,
            },
          },
          {
            arrayFilters: [{ 'elem.vendorId': settlement.vendorId._id }],
          }
        );
      }
    }

    // Ledger record for payout deduction from balance
    if (settlement.vendorId) {
      const vendorIdVal = settlement.vendorId._id || settlement.vendorId;
      const updatedVendor = await Vendor.findOneAndUpdate(
        { _id: vendorIdVal },
        [{ $set: { balance: { $max: [0, { $subtract: [{ $ifNull: ['$balance', 0] }, Number(settlement.netPayable) || 0] }] } } }],
        { new: true }
      );
      if (updatedVendor) {
        const remainingBalance = Math.round(((updatedVendor.balance || 0)) * 100) / 100;

        await VendorLedger.create({
          vendorId: updatedVendor._id,
          suborderId: settlement.suborderId,
          transactionType: 'PAYOUT',
          credit: 0,
          debit: settlement.netPayable,
          balanceSnapshot: remainingBalance,
          description: `Vendor payout completed: Ref ${ref} (Net ₹${settlement.netPayable})`,
        });
      }
    }

    return settlement;
  },

  /**
   * Process 3% direct vendor referral commission payout (Super Admin marks referral payout as PAID).
   */
  async processVendorReferralPayout(referralCommissionId, { payoutReference, notes, processedBy } = {}) {
    const refComm = await VendorReferralCommission.findById(referralCommissionId)
      .populate('referrerVendorId')
      .populate('sellingVendorId');
    if (!refComm) {
      throw new Error('Referral commission record not found');
    }

    if (refComm.settlementStatus === 'PAID') {
      throw new Error('Referral commission has already been paid out');
    }

    // 1. Verify status
    if (['CANCELLED', 'REVERSED', 'ON_HOLD', 'BLOCKED', 'FAILED'].includes(refComm.settlementStatus)) {
      throw new Error(`Cannot release referral commission in status: ${refComm.settlementStatus}`);
    }

    // 2. Verify 15-day holding period has elapsed
    const now = new Date();
    if (refComm.eligibleAt && new Date(refComm.eligibleAt) > now) {
      throw new Error(`Referral commission payout is scheduled in the 15-day holding period until ${new Date(refComm.eligibleAt).toISOString()}`);
    }

    // 3. Verify suborder & order status
    const suborder = await VendorOrder.findById(refComm.suborderId);
    if (suborder) {
      if (['CANCELLED', 'RETURNED', 'REFUNDED'].includes(suborder.status)) {
        throw new Error(`Cannot release referral payout: suborder is ${suborder.status}`);
      }
      const order = await Order.findById(suborder.parentOrderId);
      if (order) {
        if (['CANCELLED', 'REFUNDED'].includes(order.orderStatus) || order.paymentStatus === 'REFUNDED') {
          throw new Error('Cannot release referral payout: parent order is cancelled or refunded');
        }
        if (order.paymentStatus !== 'PAID' && order.paymentMethod !== 'COD') {
          throw new Error('Cannot release referral payout: customer payment is not verified');
        }
      }
    }

    const ref = payoutReference || `REF-PAY-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const paidTimestamp = new Date();

    refComm.settlementStatus = 'PAID';
    refComm.paidAt = paidTimestamp;
    refComm.payoutReference = ref;
    if (notes) refComm.notes = notes;
    await refComm.save();

    // Update VendorOrder
    await VendorOrder.findByIdAndUpdate(refComm.suborderId, {
      referralSettlementStatus: 'PAID',
      referralSettlementPaidAt: paidTimestamp,
      referralPayoutReference: ref,
    });

    // Update Order line items
    if (refComm.suborderId) {
      const suborder = await VendorOrder.findById(refComm.suborderId);
      if (suborder?.parentOrderId) {
        await Order.updateOne(
          { _id: suborder.parentOrderId, 'items.referrerVendorId': refComm.referrerVendorId._id },
          {
            $set: {
              'items.$[elem].referralSettlementStatus': 'PAID',
              'items.$[elem].referralSettlementPaidAt': paidTimestamp,
              'items.$[elem].referralPayoutReference': ref,
            },
          },
          {
            arrayFilters: [{ 'elem.referrerVendorId': refComm.referrerVendorId._id }],
          }
        );
      }
    }

    // Ledger record for payout deduction from balance
    if (refComm.referrerVendorId) {
      const vendorIdVal = refComm.referrerVendorId._id || refComm.referrerVendorId;
      const updatedVendor = await Vendor.findOneAndUpdate(
        { _id: vendorIdVal },
        [{ $set: { balance: { $max: [0, { $subtract: [{ $ifNull: ['$balance', 0] }, Number(refComm.commissionAmount) || 0] }] } } }],
        { new: true }
      );
      if (updatedVendor) {
        const remainingBalance = Math.round(((updatedVendor.balance || 0)) * 100) / 100;

        await VendorLedger.create({
          vendorId: updatedVendor._id,
          suborderId: refComm.suborderId,
          orderId: refComm.orderId,
          transactionType: 'VENDOR_REFERRAL_PAYOUT',
          credit: 0,
          debit: refComm.commissionAmount,
          balanceSnapshot: remainingBalance,
          description: `Direct vendor referral commission payout completed: Ref ${ref} (Net ₹${refComm.commissionAmount})`,
        });
      }
    }

    return refComm;
  },
};

