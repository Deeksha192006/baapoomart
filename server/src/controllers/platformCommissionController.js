import mongoose from 'mongoose';
import { Order } from '../models/Order.js';
import { VendorOrder } from '../models/VendorOrder.js';
import { Vendor } from '../models/Vendor.js';
import { VendorSettlement } from '../models/VendorSettlement.js';
import { Commission } from '../models/Commission.js';
import { VendorReferralCommission } from '../models/VendorReferralCommission.js';
import { User } from '../models/User.js';
import { platformCommissionService } from '../services/platformCommissionService.js';
import { moneyUtils } from '../utils/moneyUtils.js';
import { buildCommissionSpreadsheetML } from '../utils/commissionExportBuilder.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncWrapper } from '../utils/asyncWrapper.js';
import { parseDateRange } from './salesAnalyticsController.js';

const resolveOrderCommissionData = (order) => {
  if (
    order?.commissionSummary &&
    order.commissionSummary.version === 3 &&
    Number(order.commissionSummary.platformFeeRate || 0) === 0 &&
    Number(order.commissionSummary.totalProductsCount || 0) > 0
  ) {
    return {
      summary: order.commissionSummary,
      itemBreakdowns: null,
    };
  }
  return platformCommissionService.calculateOrderCommission(order?.items || []);
};

const getItemTwoStageAmounts = (order, item, idx, orderResolved) => {
  const lineAmount = item.lineTotal || (item.unitPrice || item.price || 0) * (item.quantity || 1);
  const hasSavedItem =
    typeof item.platformFeeAmount === 'number' &&
    Number(item.platformFeeRate || 0) === 0 &&
    Number(item.platformFeeAmount || 0) === 0 &&
    typeof item.productCommissionAmount === 'number' &&
    typeof item.platformCommission === 'number' &&
    (item.platformCommission > 0 || lineAmount === 0);

  if (hasSavedItem) {
    return {
      lineAmount,
      platformFeeRate: 0,
      platformFeeAmount: 0,
      remainingAfterPlatformFee: lineAmount,
      productCommissionRate: item.productCommissionRate ?? ((item.quantity || 1) * 5),
      productCommissionAmount: item.productCommissionAmount,
      commissionRate: item.commissionRate ?? (item.productCommissionRate ?? ((item.quantity || 1) * 5)),
      platformCommission: item.platformCommission,
      vendorShare: typeof item.vendorShare === 'number'
        ? item.vendorShare
        : moneyUtils.subtractMoney(lineAmount, item.platformCommission),
    };
  }

  const fromOrder = orderResolved?.itemBreakdowns?.[idx];
  if (fromOrder) return fromOrder;

  const fallback = platformCommissionService.calculateLine(item.unitPrice || item.price, item.quantity || 1);
  return {
    lineAmount,
    platformFeeRate: fallback.platformFeeRate,
    platformFeeAmount: fallback.platformFeeAmount,
    remainingAfterPlatformFee: fallback.remainingAfterPlatformFee,
    productCommissionRate: fallback.productCommissionRate,
    productCommissionAmount: fallback.productCommissionAmount,
    commissionRate: fallback.commissionRate,
    platformCommission: fallback.totalSuperAdminCommission,
    vendorShare: fallback.sellerNetEarnings,
  };
};

const computeCommissionOverviewData = async ({ range = 'THIS_MONTH', startDate, endDate }) => {
  const { start, end } = parseDateRange(range, startDate, endDate);

  const orders = await Order.find({ createdAt: { $gte: start, $lte: end } })
    .populate('items.vendorId', 'storeName slug')
    .lean();

  let totalVerifiedCustomerPayments = 0;
  let totalVendorProductSales = 0;
  let totalCommissionEarned = 0;
  let commissionPendingDelivery = 0;
  let commissionEligibleForSettlement = 0;
  let pendingVendorProceeds = 0;
  let totalVendorPayables = 0;
  let totalVendorPayoutsCompleted = 0;
  let totalRefundsReversals = 0;

  orders.forEach((order) => {
    const isPaid = order.paymentStatus === 'PAID' || (order.paymentMethod === 'COD' && order.orderStatus === 'DELIVERED');
    const isDelivered = order.orderStatus === 'DELIVERED';
    const isCancelled = order.orderStatus === 'CANCELLED';
    const isRefunded = order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';

    if (isPaid && !isCancelled && !isRefunded) {
      totalVerifiedCustomerPayments = moneyUtils.addMoney(totalVerifiedCustomerPayments, order.grandTotal || order.total || 0);
    }

    const resolvedOrder = resolveOrderCommissionData(order);
    order.items?.forEach((item, idx) => {
      if (!item.vendorId) return;

      const split = getItemTwoStageAmounts(order, item, idx, resolvedOrder);
      const itemAmount = split.lineAmount;
      const platformCommission = split.platformCommission;
      const vendorShare = split.vendorShare;

      if (isCancelled || isRefunded) {
        totalRefundsReversals = moneyUtils.addMoney(totalRefundsReversals, itemAmount);
        return;
      }

      if (isPaid) {
        totalVendorProductSales = moneyUtils.addMoney(totalVendorProductSales, itemAmount);

        const isSettled = item.settlementStatus === 'PAID';
        if (isSettled || isDelivered) {
          totalCommissionEarned = moneyUtils.addMoney(totalCommissionEarned, platformCommission);
          commissionEligibleForSettlement = moneyUtils.addMoney(commissionEligibleForSettlement, platformCommission);

          if (isSettled) {
            totalVendorPayoutsCompleted = moneyUtils.addMoney(totalVendorPayoutsCompleted, vendorShare);
          } else {
            totalVendorPayables = moneyUtils.addMoney(totalVendorPayables, vendorShare);
          }
        } else {
          commissionPendingDelivery = moneyUtils.addMoney(commissionPendingDelivery, platformCommission);
          pendingVendorProceeds = moneyUtils.addMoney(pendingVendorProceeds, vendorShare);
        }
      }
    });
  });

  const settlements = await VendorSettlement.find({ createdAt: { $gte: start, $lte: end } }).lean();
  let amountEligibleForPayout = 0;
  let failedOrHeldPayouts = 0;
  let totalSettlementPayouts = 0;
  let totalSettlementCommission = 0;
  const now = new Date();

  settlements.forEach((s) => {
    if (s.status === 'PAID' || s.settlementStatus === 'PAID') {
      totalSettlementPayouts = moneyUtils.addMoney(totalSettlementPayouts, s.netPayable || s.vendorPayoutAmount || 0);
      totalSettlementCommission = moneyUtils.addMoney(totalSettlementCommission, s.platformCommission || 0);
    }
    if (s.status === 'ELIGIBLE' && s.eligibleAt && new Date(s.eligibleAt) <= now) {
      amountEligibleForPayout = moneyUtils.addMoney(amountEligibleForPayout, s.netPayable || s.vendorPayoutAmount || 0);
    }
    if (['ON_HOLD', 'FAILED', 'BLOCKED'].includes(s.status)) {
      failedOrHeldPayouts = moneyUtils.addMoney(failedOrHeldPayouts, s.netPayable || s.vendorPayoutAmount || 0);
    }
  });

  if (totalSettlementPayouts > totalVendorPayoutsCompleted) {
    totalVendorPayoutsCompleted = totalSettlementPayouts;
  }
  if (totalSettlementCommission > totalCommissionEarned) {
    totalCommissionEarned = totalSettlementCommission;
  }

  return {
    start,
    end,
    metricsPayload: {
      totalVerifiedCustomerPayments,
      totalEligibleProductSales: totalVendorProductSales,
      totalVendorProductSales,
      totalPlatformCommissionEarned: totalCommissionEarned,
      totalCommissionEarned,
      commissionPendingDelivery,
      commissionEligibleForSettlement,
      pendingVendorProceeds,
      amountEligibleForPayout,
      totalVendorPayables,
      totalVendorPayoutsCompleted,
      completedVendorPayouts: totalVendorPayoutsCompleted,
      failedOrHeldPayouts,
      totalRefundsReversals,
      effectiveRate: 5,
    },
  };
};

const queryFilteredTransactions = async ({
  range = 'THIS_MONTH',
  startDate,
  endDate,
  vendorId,
  productName,
  orderId,
  paymentStatus,
  deliveryStatus,
  settlementStatus,
  search,
}) => {
  const { start, end } = parseDateRange(range, startDate, endDate);
  const query = { createdAt: { $gte: start, $lte: end } };

  if (paymentStatus && paymentStatus !== 'ALL') {
    query.paymentStatus = paymentStatus;
  }
  if (deliveryStatus && deliveryStatus !== 'ALL') {
    query.orderStatus = deliveryStatus;
  }
  if (orderId) {
    query.$or = [
      { orderNumber: { $regex: orderId, $options: 'i' } },
      { publicOrderId: { $regex: orderId, $options: 'i' } },
    ];
  }

  const orders = await Order.find(query)
    .populate('userId', 'name email phone')
    .populate('items.vendorId', 'storeName slug')
    .sort({ createdAt: -1 })
    .lean();

  const transactions = [];

  orders.forEach((order) => {
    const resolvedOrder = resolveOrderCommissionData(order);
    order.items?.forEach((item, idx) => {
      if (!item.vendorId) return;

      const vId = item.vendorId._id ? item.vendorId._id.toString() : item.vendorId.toString();
      if (vendorId && vId !== vendorId.toString()) return;

      const pName = item.productNameSnapshot || item.name || '';
      if (productName && !pName.toLowerCase().includes(productName.toLowerCase())) return;

      if (search) {
        const s = search.toLowerCase();
        const matches =
          (order.orderNumber && order.orderNumber.toLowerCase().includes(s)) ||
          pName.toLowerCase().includes(s) ||
          (order.userId?.name && order.userId.name.toLowerCase().includes(s)) ||
          (item.vendorId?.storeName && item.vendorId.storeName.toLowerCase().includes(s));
        if (!matches) return;
      }

      const split = getItemTwoStageAmounts(order, item, idx, resolvedOrder);
      const itemEligible = split.lineAmount;
      const commissionRate = split.commissionRate;
      const platformCommission = split.platformCommission;
      const vendorShare = split.vendorShare;

      let sStatus = item.settlementStatus || 'PENDING_DELIVERY';
      if (order.orderStatus === 'CANCELLED') sStatus = 'CANCELLED';
      else if (order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED') sStatus = 'REVERSED';
      else if (item.settlementStatus === 'PAID') sStatus = 'PAID';
      else if (order.orderStatus === 'DELIVERED' && (order.paymentStatus === 'PAID' || order.paymentMethod === 'COD')) {
        sStatus = 'ELIGIBLE';
      }

      if (settlementStatus && settlementStatus !== 'ALL' && sStatus !== settlementStatus) {
        return;
      }

      transactions.push({
        _id: `${order._id}_${item._id}`,
        orderId: order._id,
        orderItemId: item._id,
        orderNumber: order.orderNumber,
        publicOrderId: order.publicOrderId,
        orderDate: order.createdAt,
        deliveryDate: item.deliveredAt || (order.orderStatus === 'DELIVERED' ? order.updatedAt : null),
        customerName: order.userId?.name || 'Customer',
        customerEmail: order.userId?.email || '',
        vendorId: vId,
        vendorName: item.vendorId?.storeName || 'Vendor',
        productId: item.productId,
        productName: pName,
        sku: item.skuSnapshot || item.variantSku || 'N/A',
        quantity: item.quantity || 1,
        unitPrice: item.unitPrice || item.price || 0,
        eligibleSaleAmount: itemEligible,
        platformFeeRate: split.platformFeeRate,
        platformFeeAmount: split.platformFeeAmount,
        remainingAfterPlatformFee: split.remainingAfterPlatformFee,
        productCommissionRate: split.productCommissionRate,
        productCommissionAmount: split.productCommissionAmount,
        commissionRate,
        platformCommission,
        vendorShare,
        paymentStatus: order.paymentStatus,
        deliveryStatus: order.orderStatus,
        settlementStatus: sStatus,
        transactionReference: order.paymentId || `TXN-${order.orderNumber}`,
        payoutReference: item.payoutReference || '',
      });
    });
  });

  return { start, end, transactions };
};

const buildVendorSummariesList = async ({ range = 'THIS_MONTH', startDate, endDate }) => {
  const { start, end } = parseDateRange(range, startDate, endDate);

  const orders = await Order.find({ createdAt: { $gte: start, $lte: end } })
    .populate('items.vendorId', 'storeName slug phone email')
    .lean();

  const vendorMap = new Map();

  orders.forEach((order) => {
    const isCancelled = order.orderStatus === 'CANCELLED';
    const isRefunded = order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';
    if (isCancelled || isRefunded) return;
    const isPaid = order.paymentStatus === 'PAID' || (order.paymentMethod === 'COD' && order.orderStatus === 'DELIVERED');
    const isDelivered = order.orderStatus === 'DELIVERED';
    const resolvedOrder = resolveOrderCommissionData(order);

    order.items?.forEach((item, idx) => {
      if (!item.vendorId) return;
      const vId = item.vendorId._id ? item.vendorId._id.toString() : item.vendorId.toString();

      if (!vendorMap.has(vId)) {
        vendorMap.set(vId, {
          vendorId: vId,
          storeName: item.vendorId?.storeName || 'Vendor',
          email: item.vendorId?.email || '',
          totalOrders: new Set(),
          totalUnits: 0,
          grossSales: 0,
          platformCommissionTotal: 0,
          vendorEarningsTotal: 0,
          paidCommission: 0,
          pendingCommission: 0,
          eligiblePayable: 0,
          paidOutTotal: 0,
        });
      }

      const vRec = vendorMap.get(vId);
      const split = getItemTwoStageAmounts(order, item, idx, resolvedOrder);
      const itemEligible = split.lineAmount;
      const platformCommission = split.platformCommission;
      const vendorShare = split.vendorShare;

      vRec.totalOrders.add(order._id.toString());
      vRec.totalUnits += item.quantity || 1;
      vRec.grossSales = moneyUtils.addMoney(vRec.grossSales, itemEligible);
      vRec.platformCommissionTotal = moneyUtils.addMoney(vRec.platformCommissionTotal, platformCommission);
      vRec.vendorEarningsTotal = moneyUtils.addMoney(vRec.vendorEarningsTotal, vendorShare);

      if (isPaid) {
        vRec.paidCommission = moneyUtils.addMoney(vRec.paidCommission, platformCommission);
        const isSettled = item.settlementStatus === 'PAID';
        if (isSettled) {
          vRec.paidOutTotal = moneyUtils.addMoney(vRec.paidOutTotal, vendorShare);
        } else if (isDelivered) {
          vRec.eligiblePayable = moneyUtils.addMoney(vRec.eligiblePayable, vendorShare);
        } else {
          vRec.pendingCommission = moneyUtils.addMoney(vRec.pendingCommission, platformCommission);
        }
      } else {
        vRec.pendingCommission = moneyUtils.addMoney(vRec.pendingCommission, platformCommission);
      }
    });
  });

  return Array.from(vendorMap.values()).map((v) => ({
    ...v,
    totalOrders: v.totalOrders.size,
  }));
};

const buildProductSummariesList = async ({ range = 'THIS_MONTH', startDate, endDate }) => {
  const { start, end } = parseDateRange(range, startDate, endDate);

  const orders = await Order.find({ createdAt: { $gte: start, $lte: end } })
    .populate('items.vendorId', 'storeName slug')
    .populate('items.productId', 'name sku images')
    .lean();

  const productMap = new Map();

  orders.forEach((order) => {
    const isCancelled = order.orderStatus === 'CANCELLED';
    const isRefunded = order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';
    if (isCancelled || isRefunded) return;
    const isPaid = order.paymentStatus === 'PAID' || (order.paymentMethod === 'COD' && order.orderStatus === 'DELIVERED');
    const resolvedOrder = resolveOrderCommissionData(order);

    order.items?.forEach((item, idx) => {
      if (!item.vendorId) return;
      const pId = item.productId?._id ? item.productId._id.toString() : (item.productId?.toString() || item.skuSnapshot);

      const split = getItemTwoStageAmounts(order, item, idx, resolvedOrder);
      if (!productMap.has(pId)) {
        productMap.set(pId, {
          productId: pId,
          productName: item.productNameSnapshot || item.productId?.name || item.name || 'Product',
          sku: item.skuSnapshot || item.productId?.sku || 'N/A',
          vendorId: item.vendorId?._id || item.vendorId,
          vendorName: item.vendorId?.storeName || 'Vendor',
          image: item.productImageSnapshot || item.productId?.images?.[0] || item.image || '',
          unitPrice: item.unitPrice || item.price || 0,
          totalUnitsSold: 0,
          grossSales: 0,
          commissionRate: split.commissionRate,
          platformCommission: 0,
          vendorProceeds: 0,
          paidSales: 0,
          paidCommission: 0,
          pendingSales: 0,
          pendingCommission: 0,
        });
      }

      const pRec = productMap.get(pId);
      const qty = item.quantity || 1;
      const lineTotal = split.lineAmount;
      const comm = split.platformCommission;
      const vShare = split.vendorShare;

      pRec.totalUnitsSold += qty;
      pRec.grossSales = moneyUtils.addMoney(pRec.grossSales, lineTotal);
      pRec.platformCommission = moneyUtils.addMoney(pRec.platformCommission, comm);
      pRec.vendorProceeds = moneyUtils.addMoney(pRec.vendorProceeds, vShare);

      if (isPaid) {
        pRec.paidSales = moneyUtils.addMoney(pRec.paidSales, lineTotal);
        pRec.paidCommission = moneyUtils.addMoney(pRec.paidCommission, comm);
      } else {
        pRec.pendingSales = moneyUtils.addMoney(pRec.pendingSales, lineTotal);
        pRec.pendingCommission = moneyUtils.addMoney(pRec.pendingCommission, comm);
      }
    });
  });

  return Array.from(productMap.values()).sort((a, b) => b.grossSales - a.grossSales);
};

const buildAdminCommissionWorkbookData = async (reqQuery) => {
  const { range = 'THIS_MONTH', startDate, endDate } = reqQuery;
  const { start, end, metricsPayload } = await computeCommissionOverviewData({ range, startDate, endDate });
  const { transactions } = await queryFilteredTransactions(reqQuery);
  const vendors = await buildVendorSummariesList({ range, startDate, endDate });
  const products = await buildProductSummariesList({ range, startDate, endDate });

  const settlementDocs = await VendorSettlement.find({ createdAt: { $gte: start, $lte: end } })
    .populate('vendorId', 'storeName')
    .populate({ path: 'suborderId', select: 'subOrderNumber' })
    .sort({ createdAt: -1 })
    .lean();

  const settlements = settlementDocs.map((s) => ({
    _id: s._id,
    suborderNumber: s.suborderId?.subOrderNumber || s.suborderNumber || 'N/A',
    vendorName: s.vendorId?.storeName || 'Vendor',
    grossAmount: s.grossAmount || 0,
    platformCommission: s.platformCommission || 0,
    netPayable: s.netPayable || s.vendorPayoutAmount || 0,
    status: s.status || s.settlementStatus || 'PENDING',
    eligibleAt: s.eligibleAt || null,
    paidAt: s.paidAt || null,
    payoutReference: s.payoutReference || '',
  }));

  const referralDocs = await VendorReferralCommission.find({ createdAt: { $gte: start, $lte: end } })
    .populate('referrerVendorId', 'storeName')
    .populate('sellingVendorId', 'storeName')
    .populate('orderId', 'orderNumber')
    .populate('suborderId', 'subOrderNumber suborderNumber')
    .sort({ createdAt: -1 })
    .lean();

  const referrals = referralDocs.map((r) => ({
    _id: r._id,
    orderNumber: r.orderId?.orderNumber || 'N/A',
    suborderNumber: r.suborderId?.subOrderNumber || r.suborderId?.suborderNumber || 'N/A',
    referrerVendor: r.referrerVendorId?.storeName || 'Referrer Vendor',
    sellingVendor: r.sellingVendorId?.storeName || 'Selling Vendor',
    eligibleSaleAmount: r.eligibleSaleAmount || 0,
    commissionRate: r.commissionRate || 3,
    commissionAmount: r.commissionAmount || 0,
    settlementStatus: r.settlementStatus || 'PENDING',
    eligibleAt: r.eligibleAt || null,
    paidAt: r.paidAt || null,
    payoutReference: r.payoutReference || '',
  }));

  const transactionTotals = transactions.reduce(
    (acc, t) => {
      acc.count += 1;
      acc.totalUnits += t.quantity || 1;
      acc.totalSaleAmount = moneyUtils.addMoney(acc.totalSaleAmount, t.eligibleSaleAmount || 0);
      acc.totalPlatformCommission = moneyUtils.addMoney(acc.totalPlatformCommission, t.platformCommission || 0);
      acc.totalVendorShare = moneyUtils.addMoney(acc.totalVendorShare, t.vendorShare || 0);
      return acc;
    },
    { count: 0, totalUnits: 0, totalSaleAmount: 0, totalPlatformCommission: 0, totalVendorShare: 0 }
  );

  const vendorTotals = vendors.reduce(
    (acc, v) => {
      acc.totalOrders += v.totalOrders || 0;
      acc.totalUnits += v.totalUnits || 0;
      acc.grossSales = moneyUtils.addMoney(acc.grossSales, v.grossSales || 0);
      acc.platformCommissionTotal = moneyUtils.addMoney(acc.platformCommissionTotal, v.platformCommissionTotal || 0);
      acc.vendorEarningsTotal = moneyUtils.addMoney(acc.vendorEarningsTotal, v.vendorEarningsTotal || 0);
      acc.paidCommission = moneyUtils.addMoney(acc.paidCommission, v.paidCommission || 0);
      acc.eligiblePayable = moneyUtils.addMoney(acc.eligiblePayable, v.eligiblePayable || 0);
      acc.paidOutTotal = moneyUtils.addMoney(acc.paidOutTotal, v.paidOutTotal || 0);
      acc.pendingCommission = moneyUtils.addMoney(acc.pendingCommission, v.pendingCommission || 0);
      return acc;
    },
    { totalOrders: 0, totalUnits: 0, grossSales: 0, platformCommissionTotal: 0, vendorEarningsTotal: 0, paidCommission: 0, eligiblePayable: 0, paidOutTotal: 0, pendingCommission: 0 }
  );

  const productTotals = products.reduce(
    (acc, p) => {
      acc.totalUnitsSold += p.totalUnitsSold || 0;
      acc.grossSales = moneyUtils.addMoney(acc.grossSales, p.grossSales || 0);
      acc.platformCommission = moneyUtils.addMoney(acc.platformCommission, p.platformCommission || 0);
      acc.paidSales = moneyUtils.addMoney(acc.paidSales, p.paidSales || 0);
      acc.paidCommission = moneyUtils.addMoney(acc.paidCommission, p.paidCommission || 0);
      acc.pendingSales = moneyUtils.addMoney(acc.pendingSales, p.pendingSales || 0);
      acc.pendingCommission = moneyUtils.addMoney(acc.pendingCommission, p.pendingCommission || 0);
      acc.vendorProceeds = moneyUtils.addMoney(acc.vendorProceeds, p.vendorProceeds || 0);
      return acc;
    },
    { totalUnitsSold: 0, grossSales: 0, platformCommission: 0, paidSales: 0, paidCommission: 0, pendingSales: 0, pendingCommission: 0, vendorProceeds: 0 }
  );

  const settlementTotals = settlements.reduce(
    (acc, s) => {
      acc.grossAmount = moneyUtils.addMoney(acc.grossAmount, s.grossAmount || 0);
      acc.platformCommission = moneyUtils.addMoney(acc.platformCommission, s.platformCommission || 0);
      acc.netPayable = moneyUtils.addMoney(acc.netPayable, s.netPayable || 0);
      return acc;
    },
    { grossAmount: 0, platformCommission: 0, netPayable: 0 }
  );

  const referralTotals = referrals.reduce(
    (acc, r) => {
      acc.eligibleSaleAmount = moneyUtils.addMoney(acc.eligibleSaleAmount, r.eligibleSaleAmount || 0);
      acc.commissionAmount = moneyUtils.addMoney(acc.commissionAmount, r.commissionAmount || 0);
      return acc;
    },
    { eligibleSaleAmount: 0, commissionAmount: 0 }
  );

  const orderDocs = await Order.find({ createdAt: { $gte: start, $lte: end } })
    .populate('userId', 'name email phone')
    .populate('items.vendorId', 'storeName slug')
    .sort({ createdAt: -1 })
    .lean();

  const orderSummaries = [];
  orderDocs.forEach((order) => {
    const isCancelled = order.orderStatus === 'CANCELLED';
    const isRefunded = order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';
    if (isCancelled || isRefunded) return;
    const vendorItems = (order.items || []).filter((it) => Boolean(it.vendorId));
    if (vendorItems.length === 0) return;

    const { summary } = resolveOrderCommissionData(order);
    const sellers = Array.from(new Set(vendorItems.map((it) => it.vendorId?.storeName || 'Vendor'))).join(', ');
    orderSummaries.push({
      orderNumber: order.orderNumber,
      customerName: order.userId?.name || 'Customer',
      sellerName: sellers,
      orderDate: order.createdAt,
      totalProductsCount: summary.totalProductsCount,
      totalSalesAmount: summary.totalSalesAmount,
      platformFeeRate: summary.platformFeeRate,
      platformFeeAmount: summary.platformFeeAmount,
      remainingAfterPlatformFee: summary.remainingAfterPlatformFee,
      productCommissionRate: summary.productCommissionRate,
      productCommissionAmount: summary.productCommissionAmount,
      totalSuperAdminCommission: summary.totalSuperAdminCommission,
      sellerNetEarnings: summary.sellerNetEarnings,
      paymentStatus: order.paymentStatus,
    });
  });

  const orderTotals = orderSummaries.reduce(
    (acc, o) => {
      acc.totalProductsCount += o.totalProductsCount || 0;
      acc.totalSalesAmount = moneyUtils.addMoney(acc.totalSalesAmount, o.totalSalesAmount || 0);
      acc.platformFeeAmount = moneyUtils.addMoney(acc.platformFeeAmount, o.platformFeeAmount || 0);
      acc.remainingAfterPlatformFee = moneyUtils.addMoney(acc.remainingAfterPlatformFee, o.remainingAfterPlatformFee || 0);
      acc.productCommissionAmount = moneyUtils.addMoney(acc.productCommissionAmount, o.productCommissionAmount || 0);
      acc.totalSuperAdminCommission = moneyUtils.addMoney(acc.totalSuperAdminCommission, o.totalSuperAdminCommission || 0);
      acc.sellerNetEarnings = moneyUtils.addMoney(acc.sellerNetEarnings, o.sellerNetEarnings || 0);
      return acc;
    },
    {
      totalProductsCount: 0,
      totalSalesAmount: 0,
      platformFeeAmount: 0,
      remainingAfterPlatformFee: 0,
      productCommissionAmount: 0,
      totalSuperAdminCommission: 0,
      sellerNetEarnings: 0,
    }
  );

  return {
    range,
    startDate: start,
    endDate: end,
    generatedAt: new Date().toISOString(),
    overview: metricsPayload,
    orderSummaries,
    orderTotals,
    transactions,
    transactionTotals,
    vendors,
    vendorTotals,
    products,
    productTotals,
    settlements,
    settlementTotals,
    referrals,
    referralTotals,
  };
};

// =========================================================================
// 1. SUPER ADMIN: COMMISSION OVERVIEW (8 KPI Summary Cards)
// =========================================================================
export const getAdminCommissionOverview = asyncWrapper(async (req, res) => {
  const { range = 'THIS_MONTH', startDate, endDate } = req.query;
  const { start, end, metricsPayload } = await computeCommissionOverviewData({ range, startDate, endDate });

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        range,
        startDate: start,
        endDate: end,
        ...metricsPayload,
        metrics: metricsPayload,
      },
      'Commission overview metrics retrieved successfully'
    )
  );
});

// =========================================================================
// 2. SUPER ADMIN: COMMISSION TRANSACTIONS TABLE
// =========================================================================
export const getAdminCommissionTransactions = asyncWrapper(async (req, res) => {
  const { page = 1, limit = 25 } = req.query;
  const { transactions } = await queryFilteredTransactions(req.query);

  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 25;
  const total = transactions.length;
  const startIndex = (pageNum - 1) * limitNum;
  const paginated = transactions.slice(startIndex, startIndex + limitNum);

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        transactions: paginated,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          pages: Math.ceil(total / limitNum) || 1,
        },
      },
      'Commission transactions retrieved'
    )
  );
});

// =========================================================================
// 3. SUPER ADMIN: VENDOR-WISE COMMISSIONS SUMMARY
// =========================================================================
export const getAdminVendorCommissionsSummary = asyncWrapper(async (req, res) => {
  const { range = 'THIS_MONTH', startDate, endDate } = req.query;
  const list = await buildVendorSummariesList({ range, startDate, endDate });

  return res.status(200).json(
    new ApiResponse(200, { vendors: list }, 'Vendor commissions summary retrieved')
  );
});

// =========================================================================
// 4. SUPER ADMIN: SETTLEMENTS LEDGER & ACTIONS
// =========================================================================
export const getAdminSettlements = asyncWrapper(async (req, res) => {
  const { status, vendorId, page = 1, limit = 25 } = req.query;

  const query = {};
  if (status && status !== 'ALL') {
    query.status = status;
  }
  if (vendorId) {
    query.vendorId = vendorId;
  }

  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 25;

  const settlements = await VendorSettlement.find(query)
    .populate('vendorId', 'storeName slug phone email balance')
    .populate({
      path: 'suborderId',
      select: 'subOrderNumber items status grandTotal deliveredAt parentOrderId',
    })
    .sort({ createdAt: -1 })
    .skip((pageNum - 1) * limitNum)
    .limit(limitNum)
    .lean();

  const total = await VendorSettlement.countDocuments(query);

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        settlements,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          pages: Math.ceil(total / limitNum) || 1,
        },
      },
      'Vendor settlements retrieved'
    )
  );
});

export const approveAdminSettlement = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const settlement = await VendorSettlement.findById(id);
  if (!settlement) {
    throw new ApiError(404, 'Settlement record not found');
  }

  settlement.status = 'PROCESSING';
  await settlement.save();

  return res.status(200).json(new ApiResponse(200, settlement, 'Settlement approved for processing'));
});

export const processAdminSettlementPayout = asyncWrapper(async (req, res) => {
  const { id } = req.params;
  const { payoutReference, notes } = req.body;

  const updatedSettlement = await platformCommissionService.processVendorPayout(id, {
    payoutReference,
    notes,
    processedBy: req.user._id,
  });

  return res.status(200).json(
    new ApiResponse(200, updatedSettlement, 'Vendor payout successfully recorded and paid')
  );
});

// =========================================================================
// 5. SUPER ADMIN: EXPORT COMMISSIONS CSV, EXCEL & IN-APP WORKBOOK DATA
// =========================================================================
export const exportAdminCommissionsCsv = asyncWrapper(async (req, res) => {
  const { transactions } = await queryFilteredTransactions(req.query);

  let csv = '\uFEFFOrder ID,Order Date,Customer Name,Vendor Name,Product Name,SKU,Quantity,Unit Price (INR),Product Sale Amount (INR),Platform Commission Rate,Platform Commission (INR),Vendor Share (INR),Payment Status,Delivery Status,Settlement Status,Payout Reference\n';

  let totalQty = 0;
  let totalSale = 0;
  let totalCommission = 0;
  let totalVendorShare = 0;

  transactions.forEach((tx) => {
    totalQty += tx.quantity || 1;
    totalSale = moneyUtils.addMoney(totalSale, tx.eligibleSaleAmount || 0);
    totalCommission = moneyUtils.addMoney(totalCommission, tx.platformCommission || 0);
    totalVendorShare = moneyUtils.addMoney(totalVendorShare, tx.vendorShare || 0);

    const row = [
      `"${tx.orderNumber || ''}"`,
      `"${tx.orderDate ? new Date(tx.orderDate).toISOString() : ''}"`,
      `"${String(tx.customerName || 'Customer').replace(/"/g, '""')}"`,
      `"${String(tx.vendorName || 'Vendor').replace(/"/g, '""')}"`,
      `"${String(tx.productName || '').replace(/"/g, '""')}"`,
      `"${String(tx.sku || 'N/A').replace(/"/g, '""')}"`,
      tx.quantity || 1,
      tx.unitPrice || 0,
      tx.eligibleSaleAmount || 0,
      `"${tx.commissionRate ?? 5}%"`,
      tx.platformCommission || 0,
      tx.vendorShare || 0,
      `"${tx.paymentStatus || ''}"`,
      `"${tx.deliveryStatus || ''}"`,
      `"${tx.settlementStatus || ''}"`,
      `"${tx.payoutReference || ''}"`,
    ];
    csv += row.join(',') + '\n';
  });

  csv += [
    '"TOTALS"',
    '""',
    `"${transactions.length} items"`,
    '""',
    '""',
    '""',
    totalQty,
    '""',
    totalSale.toFixed(2),
    '"5%"',
    totalCommission.toFixed(2),
    totalVendorShare.toFixed(2),
    '""',
    '""',
    '""',
    '""',
  ].join(',') + '\n';

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="baapoo_mart_commissions_${Date.now()}.csv"`);
  return res.status(200).send(csv);
});

export const getAdminCommissionWorkbook = asyncWrapper(async (req, res) => {
  const workbook = await buildAdminCommissionWorkbookData(req.query);
  return res.status(200).json(
    new ApiResponse(200, workbook, 'Platform commission workbook retrieved successfully')
  );
});

export const exportAdminCommissionsExcel = asyncWrapper(async (req, res) => {
  const workbook = await buildAdminCommissionWorkbookData(req.query);
  const xml = buildCommissionSpreadsheetML(workbook);
  const rangeSlug = String(req.query.range || 'THIS_MONTH').toLowerCase().replace(/[^a-z0-9_]/g, '_');

  res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="baapoo_mart_commissions_${rangeSlug}_${Date.now()}.xls"`);
  return res.status(200).send(`\uFEFF${xml}`);
});

// =========================================================================
// 6. VENDOR DASHBOARD: SALES & EARNINGS
// =========================================================================
export const getVendorEarnings = asyncWrapper(async (req, res) => {
  // Find vendor profile belonging to this user (or Admin preview)
  let vendor = await Vendor.findOne({ userId: req.user._id });
  if (!vendor && (req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN')) {
    vendor = await Vendor.findOne();
  }
  if (!vendor) {
    return res.status(200).json(new ApiResponse(200, {
      metrics: {
        totalProductSales: 0,
        totalPlatformCommission: 0,
        earningsPendingDelivery: 0,
        earningsEligibleForSettlement: 0,
        totalAmountPaidOut: 0,
        currentPayableBalance: 0,
        refundedReversedAmounts: 0,
        commissionRate: 5,
      },
      items: [],
    }, 'No vendor earnings found'));
  }

  // Fetch all orders containing this vendor's products
  const orders = await Order.find({ 'items.vendorId': vendor._id })
    .populate('userId', 'name')
    .sort({ createdAt: -1 })
    .lean();

  let totalProductSales = 0;
  let totalPlatformCommission = 0;
  let earningsPendingDelivery = 0;
  let earningsEligibleForSettlement = 0;
  let totalAmountPaidOut = 0;
  let refundedReversedAmounts = 0;

  const orderItemsList = [];

  orders.forEach((order) => {
    const isPaid = order.paymentStatus === 'PAID' || (order.paymentMethod === 'COD' && order.orderStatus === 'DELIVERED');
    const isDelivered = order.orderStatus === 'DELIVERED';
    const isCancelled = order.orderStatus === 'CANCELLED';
    const isRefunded = order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';

    order.items?.forEach((item) => {
      if (!item.vendorId || item.vendorId.toString() !== vendor._id.toString()) return;

      const itemEligible = item.lineTotal || (item.unitPrice || 0) * (item.quantity || 1);
      const platformCommission = typeof item.platformCommission === 'number'
        ? item.platformCommission
        : platformCommissionService.calculate(itemEligible, item.quantity || 1).platformCommission;
      const vendorShare = typeof item.vendorShare === 'number'
        ? item.vendorShare
        : platformCommissionService.calculate(itemEligible, item.quantity || 1).vendorShare;

      let sStatus = item.settlementStatus || 'PENDING_DELIVERY';
      if (isCancelled) sStatus = 'CANCELLED';
      else if (isRefunded) sStatus = 'REVERSED';
      else if (item.settlementStatus === 'PAID') sStatus = 'PAID';
      else if (isDelivered && isPaid) sStatus = 'ELIGIBLE';

      if (isCancelled || isRefunded) {
        refundedReversedAmounts = moneyUtils.addMoney(refundedReversedAmounts, itemEligible);
      } else if (isPaid) {
        totalProductSales = moneyUtils.addMoney(totalProductSales, itemEligible);
        totalPlatformCommission = moneyUtils.addMoney(totalPlatformCommission, platformCommission);

        if (isDelivered) {
          if (sStatus === 'PAID') {
            totalAmountPaidOut = moneyUtils.addMoney(totalAmountPaidOut, vendorShare);
          } else {
            earningsEligibleForSettlement = moneyUtils.addMoney(earningsEligibleForSettlement, vendorShare);
          }
        } else {
          earningsPendingDelivery = moneyUtils.addMoney(earningsPendingDelivery, vendorShare);
        }
      }

      orderItemsList.push({
        _id: `${order._id}_${item._id}`,
        orderId: order._id,
        orderNumber: order.orderNumber,
        productName: item.productNameSnapshot || item.name,
        sku: item.skuSnapshot || item.variantSku || 'N/A',
        quantity: item.quantity,
        productSaleAmount: itemEligible,
        platformFee: platformCommission,
        vendorEarnings: vendorShare,
        paymentStatus: order.paymentStatus,
        deliveryStatus: order.orderStatus,
        settlementStatus: sStatus,
        orderDate: order.createdAt,
        deliveredAt: item.deliveredAt,
      });
    });
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        metrics: {
          totalProductSales,
          totalPlatformCommission,
          earningsPendingDelivery,
          earningsEligibleForSettlement,
          totalAmountPaidOut,
          currentPayableBalance: earningsEligibleForSettlement,
          refundedReversedAmounts,
          commissionRate: 5,
        },
        items: orderItemsList,
      },
      'Vendor sales and earnings retrieved successfully'
    )
  );
});

// =========================================================================
// 8. SUPER ADMIN: PRODUCT-WISE COMMISSION BREAKDOWN
// =========================================================================
export const getAdminProductCommissionsSummary = asyncWrapper(async (req, res) => {
  const { range = 'THIS_MONTH', startDate, endDate } = req.query;
  const products = await buildProductSummariesList({ range, startDate, endDate });

  return res.status(200).json(
    new ApiResponse(200, { products }, 'Product-wise commission breakdown retrieved')
  );
});
