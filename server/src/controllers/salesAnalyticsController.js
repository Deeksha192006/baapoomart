import mongoose from 'mongoose';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { Vendor } from '../models/Vendor.js';
import { User } from '../models/User.js';
import { Payment } from '../models/Payment.js';
import { moneyUtils } from '../utils/moneyUtils.js';
import { platformCommissionService } from '../services/platformCommissionService.js';
import { idleCustomerService } from '../services/idleCustomerService.js';
import { buildCommissionSpreadsheetML } from '../utils/commissionExportBuilder.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncWrapper } from '../utils/asyncWrapper.js';
import { cacheService } from '../services/cacheService.js';

const ADMIN_STORE_NAME = 'BAAPOO MART Admin Store';
const IST_OFFSET = 5.5 * 60 * 60 * 1000;

/**
 * Calculates start and end timestamps in UTC corresponding to IST calendar days
 */
export function parseDateRange(range = 'THIS_MONTH', customStart, customEnd) {
  const now = new Date();
  const nowIST = new Date(now.getTime() + IST_OFFSET);

  const y = nowIST.getUTCFullYear();
  const m = nowIST.getUTCMonth();
  const d = nowIST.getUTCDate();

  const getUtcFromIST = (year, month, day, hour = 0, min = 0, sec = 0, ms = 0) => {
    return new Date(Date.UTC(year, month, day, hour, min, sec, ms) - IST_OFFSET);
  };

  let start, end;
  const upperRange = (range || '').toUpperCase();

  switch (upperRange) {
    case 'TODAY':
      start = getUtcFromIST(y, m, d, 0, 0, 0, 0);
      end = getUtcFromIST(y, m, d, 23, 59, 59, 999);
      break;
    case 'YESTERDAY':
      start = getUtcFromIST(y, m, d - 1, 0, 0, 0, 0);
      end = getUtcFromIST(y, m, d - 1, 23, 59, 59, 999);
      break;
    case 'LAST_7_DAYS':
      start = getUtcFromIST(y, m, d - 6, 0, 0, 0, 0);
      end = getUtcFromIST(y, m, d, 23, 59, 59, 999);
      break;
    case 'LAST_30_DAYS':
      start = getUtcFromIST(y, m, d - 29, 0, 0, 0, 0);
      end = getUtcFromIST(y, m, d, 23, 59, 59, 999);
      break;
    case 'THIS_MONTH':
      start = getUtcFromIST(y, m, 1, 0, 0, 0, 0);
      end = getUtcFromIST(y, m, d, 23, 59, 59, 999);
      break;
    case 'PREVIOUS_MONTH':
    case 'LAST_MONTH': {
      start = getUtcFromIST(y, m - 1, 1, 0, 0, 0, 0);
      const lastDayOfPrevMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
      end = getUtcFromIST(y, m - 1, lastDayOfPrevMonth, 23, 59, 59, 999);
      break;
    }
    case 'THIS_YEAR':
      start = getUtcFromIST(y, 0, 1, 0, 0, 0, 0);
      end = getUtcFromIST(y, m, d, 23, 59, 59, 999);
      break;
    case 'CUSTOM':
      if (customStart && customEnd) {
        const [sy, sm, sd] = String(customStart).split('-').map(Number);
        const [ey, em, ed] = String(customEnd).split('-').map(Number);
        if (sy && sm && sd && ey && em && ed) {
          start = getUtcFromIST(sy, sm - 1, sd, 0, 0, 0, 0);
          end = getUtcFromIST(ey, em - 1, ed, 23, 59, 59, 999);
        } else {
          start = new Date(customStart);
          end = new Date(customEnd);
        }
        const maxSpanMs = 366 * 24 * 60 * 60 * 1000;
        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
          start = getUtcFromIST(y, m, 1, 0, 0, 0, 0);
          end = new Date();
        } else if (end.getTime() - start.getTime() > maxSpanMs) {
          start = new Date(end.getTime() - maxSpanMs);
        }
      } else {
        start = getUtcFromIST(y, m, 1, 0, 0, 0, 0);
        end = new Date();
      }
      break;
    default:
      start = getUtcFromIST(y, m, 1, 0, 0, 0, 0);
      end = new Date();
  }

  return { start, end };
}

/**
 * Checks if order counts as a completed qualifying paid sale
 */
export function isQualifyingPaidSale(order) {
  if (!order || order.orderStatus === 'CANCELLED') return false;
  if (order.paymentStatus === 'PAID') return true;
  if (
    order.paymentMethod === 'COD' &&
    ['CONFIRMED', 'PROCESSING', 'PACKED', 'READY_TO_SHIP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(order.orderStatus)
  ) {
    return true;
  }
  return false;
}

export function resolveOrderCommissionSummary(order) {
  if (
    order?.commissionSummary &&
    order.commissionSummary.version === 3 &&
    Number(order.commissionSummary.platformFeeRate || 0) === 0 &&
    Number(order.commissionSummary.totalProductsCount || 0) > 0
  ) {
    return order.commissionSummary;
  }
  const { summary } = platformCommissionService.calculateOrderCommission(order?.items || []);
  return summary;
}

/**
 * Helper to allocate line item financials without double-counting
 */
export function allocateLineItem(order, item, cachedSummary = null) {
  const lineTotal = item.lineTotal || (item.unitPrice || item.price || 0) * (item.quantity || 1);
  const itemsSubtotal = order.itemsSubtotal || order.subtotal || lineTotal || 1;
  const ratio = itemsSubtotal > 0 ? lineTotal / itemsSubtotal : 0;

  const discount = item.discountSnapshot != null && item.discountSnapshot > 0
    ? item.discountSnapshot
    : moneyUtils.roundMoney((order.discountTotal || order.discount || 0) * ratio);

  const tax = (order.taxTotal != null && order.taxTotal > 0) || (order.tax != null && order.tax > 0)
    ? moneyUtils.roundMoney((order.taxTotal || order.tax || 0) * ratio)
    : 0;

  const shipping = moneyUtils.roundMoney((order.shippingTotal || order.shippingFee || 0) * ratio);
  const finalAmount = moneyUtils.roundMoney(lineTotal - discount + tax + shipping);

  const isVendor = Boolean(item.vendorId);
  const sellerType = isVendor ? 'VENDOR' : 'ADMIN';
  const sellerName = isVendor
    ? (item.vendorId?.storeName || item.vendorNameSnapshot || 'Independent Vendor')
    : ADMIN_STORE_NAME;

  const orderSummary = cachedSummary || resolveOrderCommissionSummary(order);
  const hasSavedItemSplit =
    typeof item.platformFeeAmount === 'number' &&
    Number(item.platformFeeRate || 0) === 0 &&
    Number(item.platformFeeAmount || 0) === 0 &&
    typeof item.productCommissionAmount === 'number' &&
    typeof item.platformCommission === 'number' &&
    (item.platformCommission > 0 || lineTotal === 0);

  const platformFeeRate = 0;
  const platformFeeAmount = 0;
  const remainingAfterPlatformFee = lineTotal;
  const productCommissionRate = hasSavedItemSplit
    ? item.productCommissionRate
    : (orderSummary.productCommissionRate || (Number(item.quantity || 1) * 6));
  const productCommissionAmount = hasSavedItemSplit
    ? item.productCommissionAmount
    : Math.min(remainingAfterPlatformFee, moneyUtils.calculatePercentage(remainingAfterPlatformFee, productCommissionRate));
  const commissionAmount = hasSavedItemSplit
    ? item.platformCommission
    : productCommissionAmount;
  const vendorNetAmount = hasSavedItemSplit && typeof item.vendorShare === 'number'
    ? item.vendorShare
    : moneyUtils.subtractMoney(lineTotal, commissionAmount);
  const commissionRate = productCommissionRate;

  return {
    itemId: item._id,
    productId: item.productId?._id || item.productId,
    productName: item.productNameSnapshot || item.name || 'Product',
    sku: item.skuSnapshot || item.variantSku || 'N/A',
    image: item.productImageSnapshot || item.image || '',
    quantity: item.quantity || 1,
    unitPrice: item.unitPrice || item.price || 0,
    lineTotal,
    discount,
    tax,
    shipping,
    finalAmount,
    platformFeeRate,
    platformFeeAmount,
    remainingAfterPlatformFee,
    productCommissionRate,
    productCommissionAmount,
    commissionRate,
    commissionAmount,
    vendorNetAmount,
    isVendor,
    sellerType,
    sellerName,
    vendorId: item.vendorId?._id || item.vendorId || null,
    vendorStoreName: isVendor ? (item.vendorId?.storeName || 'Vendor') : null,
    vendorSlug: isVendor ? (item.vendorId?.slug || '') : null,
  };
}

// =========================================================================
// 1. GET SALES OVERVIEW (8 KPI Summary Cards & Period Metrics)
// =========================================================================
export const getSalesOverview = asyncWrapper(async (req, res) => {
  const { range = 'TODAY', startDate, endDate } = req.query;

  const overviewPayload = await cacheService.getOrSet(
    `sales:overview:${range}:${startDate || ''}:${endDate || ''}`,
    15,
    async () => {
      // 1. Calculate Today's boundaries for specific "Today" cards
      const todayRange = parseDateRange('TODAY');
      // 2. Calculate Active Selected Period boundaries
      const selectedRange = parseDateRange(range, startDate, endDate);

      const overviewProjection =
        'userId items grandTotal total itemsSubtotal subtotal discountTotal discount taxTotal tax shippingTotal shippingFee paymentStatus paymentMethod orderStatus commissionSummary createdAt';

      // Fetch orders for both ranges + 30-day idle customers count in parallel
      const [todayOrders, periodOrders, idleCustomersCount] = await Promise.all([
        Order.find({ createdAt: { $gte: todayRange.start, $lte: todayRange.end } })
          .select(overviewProjection)
          .populate('items.vendorId', 'storeName slug')
          .lean(),
        Order.find({ createdAt: { $gte: selectedRange.start, $lte: selectedRange.end } })
          .select(overviewProjection)
          .populate('items.vendorId', 'storeName slug')
          .lean(),
        idleCustomerService.getIdleCustomerCount({ days: 30 }),
      ]);

      const computeMetrics = (orderList) => {
        let qualifyingOrdersCount = 0;
        let qualifyingTotalSales = 0;
        let qualifyingProductsSold = 0;
        let qualifyingVendorSales = 0;
        let qualifyingAdminSales = 0;
        let totalCommissionCollected = 0;
        let totalCommissionAllActive = 0;
        let totalPlatformFeeEarnings = 0;
        let totalProductCommissionEarnings = 0;
        let totalSellerEarnings = 0;
        let allActivePlatformFeeEarnings = 0;
        let allActiveProductCommissionEarnings = 0;
        let allActiveSellerEarnings = 0;
        let allActiveOrdersCount = 0;
        let allActiveProductsSold = 0;
        let allActiveSalesRevenue = 0;

        let grossSales = 0;
        let totalDiscounts = 0;
        let totalTaxes = 0;
        let totalShipping = 0;

        let pendingOrdersCount = 0;
        let pendingOrdersAmount = 0;
        let cancelledOrdersCount = 0;
        let cancelledOrdersAmount = 0;
        let refundedOrdersCount = 0;
        let refundedOrdersAmount = 0;
        let successfulPaymentsCount = 0;
        let successfulPaymentsAmount = 0;
        let failedPaymentsCount = 0;
        let failedPaymentsAmount = 0;

        const uniqueCustomerSet = new Set();

        orderList.forEach((order) => {
          const orderTotal = order.grandTotal || order.total || 0;
          const isPaid = isQualifyingPaidSale(order);

          if (isPaid) {
            successfulPaymentsCount += 1;
            successfulPaymentsAmount = moneyUtils.addMoney(successfulPaymentsAmount, orderTotal);
          }
          if (order.paymentStatus === 'FAILED') {
            failedPaymentsCount += 1;
            failedPaymentsAmount = moneyUtils.addMoney(failedPaymentsAmount, orderTotal);
          }

          if (order.orderStatus === 'CANCELLED') {
            cancelledOrdersCount += 1;
            cancelledOrdersAmount = moneyUtils.addMoney(cancelledOrdersAmount, orderTotal);
            return;
          }

          const ordSummary = resolveOrderCommissionSummary(order);
          if (order.paymentStatus !== 'REFUNDED' && order.orderStatus !== 'REFUNDED') {
            allActiveOrdersCount += 1;
            allActiveProductsSold += ordSummary.totalProductsCount || 0;
            allActiveSalesRevenue = moneyUtils.addMoney(allActiveSalesRevenue, ordSummary.totalSalesAmount || 0);
            allActivePlatformFeeEarnings = moneyUtils.addMoney(allActivePlatformFeeEarnings, ordSummary.platformFeeAmount || 0);
            allActiveProductCommissionEarnings = moneyUtils.addMoney(allActiveProductCommissionEarnings, ordSummary.productCommissionAmount || 0);
            allActiveSellerEarnings = moneyUtils.addMoney(allActiveSellerEarnings, ordSummary.sellerNetEarnings || 0);
            totalCommissionAllActive = moneyUtils.addMoney(totalCommissionAllActive, ordSummary.totalSuperAdminCommission || 0);

            if (isPaid) {
              totalPlatformFeeEarnings = moneyUtils.addMoney(totalPlatformFeeEarnings, ordSummary.platformFeeAmount || 0);
              totalProductCommissionEarnings = moneyUtils.addMoney(totalProductCommissionEarnings, ordSummary.productCommissionAmount || 0);
              totalSellerEarnings = moneyUtils.addMoney(totalSellerEarnings, ordSummary.sellerNetEarnings || 0);
              totalCommissionCollected = moneyUtils.addMoney(totalCommissionCollected, ordSummary.totalSuperAdminCommission || 0);
            }
          }

          if (order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED') {
            refundedOrdersCount += 1;
            refundedOrdersAmount = moneyUtils.addMoney(refundedOrdersAmount, orderTotal);
          }

          if (
            order.paymentStatus !== 'FAILED' &&
            order.paymentStatus !== 'REFUNDED' &&
            order.orderStatus !== 'REFUNDED' &&
            (order.paymentStatus === 'PENDING' || order.orderStatus === 'PENDING')
          ) {
            pendingOrdersCount += 1;
            pendingOrdersAmount = moneyUtils.addMoney(pendingOrdersAmount, orderTotal);
          }

          if (isPaid) {
            qualifyingOrdersCount += 1;
            if (order.userId) uniqueCustomerSet.add(order.userId.toString());

            order.items?.forEach((item) => {
              const allocated = allocateLineItem(order, item, ordSummary);
              qualifyingProductsSold += allocated.quantity;
              grossSales = moneyUtils.addMoney(grossSales, allocated.lineTotal);
              totalDiscounts = moneyUtils.addMoney(totalDiscounts, allocated.discount);
              totalTaxes = moneyUtils.addMoney(totalTaxes, allocated.tax);
              totalShipping = moneyUtils.addMoney(totalShipping, allocated.shipping);

              if (allocated.isVendor) {
                qualifyingVendorSales = moneyUtils.addMoney(qualifyingVendorSales, allocated.finalAmount);
              } else {
                qualifyingAdminSales = moneyUtils.addMoney(qualifyingAdminSales, allocated.finalAmount);
              }
            });
          }
        });

        qualifyingTotalSales = moneyUtils.addMoney(qualifyingVendorSales, qualifyingAdminSales);
        const netSales = moneyUtils.subtractMoney(qualifyingTotalSales, refundedOrdersAmount, true);

        return {
          totalSales: qualifyingTotalSales,
          netSales,
          grossSales,
          totalOrders: qualifyingOrdersCount,
          productsSold: qualifyingProductsSold,
          vendorSales: qualifyingVendorSales,
          adminSales: qualifyingAdminSales,
          uniqueCustomers: uniqueCustomerSet.size,
          successfulPayments: { count: successfulPaymentsCount, amount: successfulPaymentsAmount },
          pendingPayments: { count: pendingOrdersCount, amount: pendingOrdersAmount },
          failedPayments: { count: failedPaymentsCount, amount: failedPaymentsAmount },
          refunds: { count: refundedOrdersCount + cancelledOrdersCount, amount: moneyUtils.addMoney(refundedOrdersAmount, cancelledOrdersAmount) },
          pendingOrdersCount,
          pendingOrdersAmount,
          cancelledOrdersCount,
          cancelledOrdersAmount,
          refundedOrdersCount,
          refundedOrdersAmount,
          totalDiscounts,
          totalTaxes,
          totalShipping,
          totalPlatformFeeEarnings,
          totalProductCommissionEarnings,
          totalSuperAdminCommissionEarnings: totalCommissionCollected,
          totalSellerEarnings,
          totalCommissionCollected,
          totalCommissionAllActive,
          allActivePlatformFeeEarnings,
          allActiveProductCommissionEarnings,
          allActiveSellerEarnings,
          allActiveOrdersCount,
          allActiveProductsSold,
          allActiveSalesRevenue,
        };
      };

      const todayMetrics = { ...computeMetrics(todayOrders), idleCustomers: idleCustomersCount };
      const periodMetrics = { ...computeMetrics(periodOrders), idleCustomers: idleCustomersCount };

      return {
        range,
        startDate: selectedRange.start,
        endDate: selectedRange.end,
        idleCustomersCount,
        idleThresholdDays: 30,
        today: todayMetrics,
        period: periodMetrics,
      };
    }
  );

  return res.status(200).json(
    new ApiResponse(
      200,
      overviewPayload,
      'Sales overview analytics retrieved successfully'
    )
  );
});

// =========================================================================
// 2. GET SALES ORDERS & LINE ITEMS (Combined, Vendor, Admin)
// =========================================================================
export const getSalesOrders = asyncWrapper(async (req, res) => {
  const {
    range = 'THIS_MONTH',
    startDate,
    endDate,
    channel = 'ALL', // 'ALL', 'VENDOR', 'ADMIN'
    vendorId,
    vendorName,
    customerId,
    customerName,
    orderId,
    productName,
    paymentStatus,
    orderStatus,
    page = 1,
    limit = 20,
    sortBy = 'createdAt',
    sortOrder = 'desc',
    viewMode = 'line-items', // 'line-items' | 'orders'
  } = req.query;

  const { start, end } = parseDateRange(range, startDate, endDate);
  const query = { createdAt: { $gte: start, $lte: end } };

  if (orderStatus && orderStatus !== 'ALL') {
    query.orderStatus = orderStatus;
  }
  if (paymentStatus && paymentStatus !== 'ALL') {
    query.paymentStatus = paymentStatus;
  }
  if (orderId) {
    query.$or = [
      { orderNumber: { $regex: orderId, $options: 'i' } },
      { publicOrderId: { $regex: orderId, $options: 'i' } },
    ];
  }
  if (customerId && mongoose.Types.ObjectId.isValid(customerId)) {
    query.userId = customerId;
  }

  const rawOrders = await Order.find(query)
    .populate('userId', 'name email phone')
    .populate('items.vendorId', 'storeName slug phone email')
    .sort({ [sortBy]: sortOrder === 'asc' ? 1 : -1 })
    .lean();

  // Deconstruct orders into line items while preserving order context
  let lineItems = [];
  const processedOrders = [];

  rawOrders.forEach((order) => {
    // Customer search filter check
    const custName = order.userId?.name || '';
    const custEmail = order.userId?.email || '';
    if (customerName && !custName.toLowerCase().includes(customerName.toLowerCase()) && !custEmail.toLowerCase().includes(customerName.toLowerCase())) {
      return;
    }

    let orderVendorSales = 0;
    let orderAdminSales = 0;
    const orderItemsAllocated = [];
    const sellerNameSet = new Set();
    const orderCommissionSummary = resolveOrderCommissionSummary(order);

    order.items?.forEach((item) => {
      const allocated = allocateLineItem(order, item, orderCommissionSummary);

      // Channel filter
      if (channel === 'VENDOR' && !allocated.isVendor) return;
      if (channel === 'ADMIN' && allocated.isVendor) return;

      // Vendor ID or Vendor Name filter
      if (vendorId && (!allocated.vendorId || allocated.vendorId.toString() !== vendorId.toString())) {
        return;
      }
      if (vendorName && (!allocated.vendorStoreName || !allocated.vendorStoreName.toLowerCase().includes(vendorName.toLowerCase()))) {
        return;
      }

      // Product Name filter
      if (productName && !allocated.productName.toLowerCase().includes(productName.toLowerCase())) {
        return;
      }

      if (allocated.isVendor) {
        orderVendorSales = moneyUtils.addMoney(orderVendorSales, allocated.finalAmount);
      } else {
        orderAdminSales = moneyUtils.addMoney(orderAdminSales, allocated.finalAmount);
      }

      sellerNameSet.add(allocated.sellerName);
      orderItemsAllocated.push(allocated);

      lineItems.push({
        _id: `${order._id}_${item._id}`,
        orderId: order._id,
        orderNumber: order.orderNumber,
        publicOrderId: order.publicOrderId,
        orderDate: order.createdAt,
        customer: {
          _id: order.userId?._id,
          name: order.userId?.name || 'Guest / Unregistered',
          email: order.userId?.email || '',
          phone: order.userId?.phone || '',
        },
        product: {
          _id: allocated.productId,
          name: allocated.productName,
          sku: allocated.sku,
          image: allocated.image,
        },
        sellerType: allocated.sellerType,
        sellerName: allocated.sellerName,
        vendorId: allocated.vendorId,
        vendorStoreName: allocated.vendorStoreName,
        quantity: allocated.quantity,
        unitPrice: allocated.unitPrice,
        itemAmount: allocated.lineTotal,
        discount: allocated.discount,
        tax: allocated.tax,
        shipping: allocated.shipping,
        finalAmount: allocated.finalAmount,
        platformFeeRate: allocated.platformFeeRate,
        platformFeeAmount: allocated.platformFeeAmount,
        remainingAfterPlatformFee: allocated.remainingAfterPlatformFee,
        productCommissionRate: allocated.productCommissionRate,
        productCommissionAmount: allocated.productCommissionAmount,
        commissionRate: allocated.commissionRate,
        commissionAmount: allocated.commissionAmount,
        vendorNetAmount: allocated.vendorNetAmount,
        paymentStatus: order.paymentStatus,
        orderStatus: order.orderStatus,
        paymentMethod: order.paymentMethod,
        orderGrandTotal: order.grandTotal || order.total,
      });
    });

    if (orderItemsAllocated.length > 0) {
      processedOrders.push({
        ...order,
        sellerNames: Array.from(sellerNameSet).join(', '),
        commissionSummary: orderCommissionSummary,
        allocatedItems: orderItemsAllocated,
        vendorSalesShare: orderVendorSales,
        adminSalesShare: orderAdminSales,
      });
    }
  });

  const filteredCommissionTotals = processedOrders.reduce(
    (acc, ord) => {
      if (ord.orderStatus === 'CANCELLED' || ord.paymentStatus === 'REFUNDED' || ord.orderStatus === 'REFUNDED') {
        return acc;
      }
      const s = ord.commissionSummary || {};
      acc.totalOrders += 1;
      acc.totalProductsSold += s.totalProductsCount || 0;
      acc.totalSalesRevenue = moneyUtils.addMoney(acc.totalSalesRevenue, s.totalSalesAmount || 0);
      acc.totalPlatformFeeEarnings = moneyUtils.addMoney(acc.totalPlatformFeeEarnings, s.platformFeeAmount || 0);
      acc.totalProductCommissionEarnings = moneyUtils.addMoney(acc.totalProductCommissionEarnings, s.productCommissionAmount || 0);
      acc.totalSuperAdminCommissionEarnings = moneyUtils.addMoney(acc.totalSuperAdminCommissionEarnings, s.totalSuperAdminCommission || 0);
      acc.totalSellerEarnings = moneyUtils.addMoney(acc.totalSellerEarnings, s.sellerNetEarnings || 0);
      return acc;
    },
    {
      totalOrders: 0,
      totalProductsSold: 0,
      totalSalesRevenue: 0,
      totalPlatformFeeEarnings: 0,
      totalProductCommissionEarnings: 0,
      totalSuperAdminCommissionEarnings: 0,
      totalSellerEarnings: 0,
    }
  );

  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 20;

  if (viewMode === 'orders') {
    const total = processedOrders.length;
    const startIndex = (pageNum - 1) * limitNum;
    const paginatedOrders = processedOrders.slice(startIndex, startIndex + limitNum);

    return res.status(200).json(
      new ApiResponse(
        200,
        {
          items: paginatedOrders,
          filteredCommissionTotals,
          pagination: {
            total,
            page: pageNum,
            limit: limitNum,
            pages: Math.ceil(total / limitNum),
          },
        },
        'Sales orders retrieved'
      )
    );
  }

  // Line-items view pagination
  const total = lineItems.length;
  const startIndex = (pageNum - 1) * limitNum;
  const paginatedItems = lineItems.slice(startIndex, startIndex + limitNum);

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        items: paginatedItems,
        orderCommissions: processedOrders.slice(0, 50),
        filteredCommissionTotals,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          pages: Math.ceil(total / limitNum),
        },
      },
      'Sales line-items retrieved'
    )
  );
});

// =========================================================================
// 3. GET SELLER-WISE SALES ANALYTICS
// =========================================================================
export const getSalesBySeller = asyncWrapper(async (req, res) => {
  const { range = 'THIS_MONTH', startDate, endDate, channel = 'ALL' } = req.query;
  const { start, end } = parseDateRange(range, startDate, endDate);

  const orders = await Order.find({ createdAt: { $gte: start, $lte: end } })
    .populate('items.vendorId', 'storeName slug phone email userId')
    .lean();

  const adminStoreSummary = {
    sellerType: 'ADMIN',
    sellerName: ADMIN_STORE_NAME,
    totalOrders: 0,
    totalUnitsSold: 0,
    grossSales: 0,
    discounts: 0,
    taxes: 0,
    shipping: 0,
    refunds: 0,
    netSales: 0,
    orderIdSet: new Set(),
  };

  const vendorMap = new Map();

  orders.forEach((order) => {
    if (order.orderStatus === 'CANCELLED') return;

    const isPaid = isQualifyingPaidSale(order);
    const isRefunded = order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';

    order.items?.forEach((item) => {
      const allocated = allocateLineItem(order, item);

      if (!allocated.isVendor) {
        // Admin item
        if (isPaid) {
          adminStoreSummary.orderIdSet.add(order._id.toString());
          adminStoreSummary.totalUnitsSold += allocated.quantity;
          adminStoreSummary.grossSales = moneyUtils.addMoney(adminStoreSummary.grossSales, allocated.lineTotal);
          adminStoreSummary.discounts = moneyUtils.addMoney(adminStoreSummary.discounts, allocated.discount);
          adminStoreSummary.taxes = moneyUtils.addMoney(adminStoreSummary.taxes, allocated.tax);
          adminStoreSummary.shipping = moneyUtils.addMoney(adminStoreSummary.shipping, allocated.shipping);
          adminStoreSummary.netSales = moneyUtils.addMoney(adminStoreSummary.netSales, allocated.finalAmount);
        }
        if (isRefunded) {
          adminStoreSummary.refunds = moneyUtils.addMoney(adminStoreSummary.refunds, allocated.finalAmount);
        }
      } else {
        // Vendor item
        const vId = allocated.vendorId?.toString();
        if (!vId) return;

        if (!vendorMap.has(vId)) {
          vendorMap.set(vId, {
            vendorId: vId,
            sellerType: 'VENDOR',
            sellerName: allocated.sellerName,
            storeName: allocated.vendorStoreName || 'Vendor',
            slug: allocated.vendorSlug || '',
            totalOrders: 0,
            totalUnitsSold: 0,
            grossSales: 0,
            discounts: 0,
            taxes: 0,
            shipping: 0,
            refunds: 0,
            netSales: 0,
            orderIdSet: new Set(),
          });
        }

        const vRecord = vendorMap.get(vId);
        if (isPaid) {
          vRecord.orderIdSet.add(order._id.toString());
          vRecord.totalUnitsSold += allocated.quantity;
          vRecord.grossSales = moneyUtils.addMoney(vRecord.grossSales, allocated.lineTotal);
          vRecord.discounts = moneyUtils.addMoney(vRecord.discounts, allocated.discount);
          vRecord.taxes = moneyUtils.addMoney(vRecord.taxes, allocated.tax);
          vRecord.shipping = moneyUtils.addMoney(vRecord.shipping, allocated.shipping);
          vRecord.netSales = moneyUtils.addMoney(vRecord.netSales, allocated.finalAmount);
        }
        if (isRefunded) {
          vRecord.refunds = moneyUtils.addMoney(vRecord.refunds, allocated.finalAmount);
        }
      }
    });
  });

  adminStoreSummary.totalOrders = adminStoreSummary.orderIdSet.size;
  delete adminStoreSummary.orderIdSet;

  const vendorsList = Array.from(vendorMap.values()).map((v) => {
    v.totalOrders = v.orderIdSet.size;
    v.netSales = moneyUtils.subtractMoney(v.netSales, v.refunds, true);
    delete v.orderIdSet;
    return v;
  });

  adminStoreSummary.netSales = moneyUtils.subtractMoney(adminStoreSummary.netSales, adminStoreSummary.refunds, true);

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        adminStore: channel === 'VENDOR' ? null : adminStoreSummary,
        vendors: channel === 'ADMIN' ? [] : vendorsList,
      },
      'Seller sales analytics retrieved successfully'
    )
  );
});

// =========================================================================
// 4. GET PRODUCT-WISE SALES ANALYTICS (Top-Selling Products)
// =========================================================================
export const getSalesByProduct = asyncWrapper(async (req, res) => {
  const { range = 'THIS_MONTH', startDate, endDate, channel = 'ALL', limit = 20 } = req.query;
  const { start, end } = parseDateRange(range, startDate, endDate);

  const orders = await Order.find({ createdAt: { $gte: start, $lte: end } })
    .populate('items.vendorId', 'storeName slug')
    .lean();

  const productMap = new Map();

  orders.forEach((order) => {
    if (order.orderStatus === 'CANCELLED') return;

    const isPaid = isQualifyingPaidSale(order);
    const isRefunded = order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';

    order.items?.forEach((item) => {
      const allocated = allocateLineItem(order, item);

      if (channel === 'VENDOR' && !allocated.isVendor) return;
      if (channel === 'ADMIN' && allocated.isVendor) return;

      const pKey = allocated.productId ? allocated.productId.toString() : allocated.productName;

      if (!productMap.has(pKey)) {
        productMap.set(pKey, {
          productId: allocated.productId,
          productName: allocated.productName,
          sku: allocated.sku,
          image: allocated.image,
          sellerType: allocated.sellerType,
          sellerName: allocated.sellerName,
          vendorId: allocated.vendorId,
          unitPrice: allocated.unitPrice,
          quantitySold: 0,
          grossSales: 0,
          discounts: 0,
          refunds: 0,
          netSales: 0,
          commissionRate: 6,
          platformCommission: 0,
          paidCommission: 0,
          pendingCommission: 0,
          vendorProceeds: 0,
        });
      }

      const pRecord = productMap.get(pKey);
      if (isRefunded) {
        pRecord.refunds = moneyUtils.addMoney(pRecord.refunds, allocated.finalAmount);
      } else {
        pRecord.quantitySold += allocated.quantity;
        pRecord.grossSales = moneyUtils.addMoney(pRecord.grossSales, allocated.lineTotal);
        pRecord.discounts = moneyUtils.addMoney(pRecord.discounts, allocated.discount);
        pRecord.netSales = moneyUtils.addMoney(pRecord.netSales, allocated.finalAmount);
        pRecord.platformCommission = moneyUtils.addMoney(pRecord.platformCommission, allocated.commissionAmount);
        pRecord.vendorProceeds = moneyUtils.addMoney(pRecord.vendorProceeds, allocated.vendorNetAmount);
        pRecord.commissionRate = pRecord.grossSales > 0
          ? Number(((pRecord.platformCommission / pRecord.grossSales) * 100).toFixed(2))
          : (allocated.commissionRate ?? 6);
        if (isPaid) {
          pRecord.paidCommission = moneyUtils.addMoney(pRecord.paidCommission, allocated.commissionAmount);
        } else {
          pRecord.pendingCommission = moneyUtils.addMoney(pRecord.pendingCommission, allocated.commissionAmount);
        }
      }
    });
  });

  const productsList = Array.from(productMap.values())
    .map((p) => ({
      ...p,
      netSales: moneyUtils.subtractMoney(p.netSales, p.refunds, true),
    }))
    .sort((a, b) => b.netSales - a.netSales)
    .slice(0, parseInt(limit, 10) || 20);

  return res.status(200).json(
    new ApiResponse(200, { products: productsList }, 'Product-wise sales analytics retrieved')
  );
});

// =========================================================================
// 5. GET SALES TRENDS (Daily & Monthly Chart Analytics)
// =========================================================================
export const getSalesTrends = asyncWrapper(async (req, res) => {
  const { range = 'THIS_MONTH', startDate, endDate } = req.query;
  const { start, end } = parseDateRange(range, startDate, endDate);

  const orders = await Order.find({ createdAt: { $gte: start, $lte: end } })
    .populate('items.vendorId', 'storeName')
    .lean();

  const dailyTrendMap = new Map();
  const monthlyTrendMap = new Map();
  const vendorDistMap = new Map();
  const statusDistMap = new Map();

  let totalVendorSales = 0;
  let totalAdminSales = 0;
  let totalVendorOrders = 0;
  let totalAdminOrders = 0;

  // Initialize daily buckets
  const curr = new Date(start);
  while (curr <= end) {
    const key = curr.toISOString().split('T')[0];
    dailyTrendMap.set(key, {
      date: key,
      totalSales: 0,
      vendorSales: 0,
      adminSales: 0,
      ordersCount: 0,
      unitsSold: 0,
    });
    curr.setDate(curr.getDate() + 1);
  }

  orders.forEach((order) => {
    // Status distribution (tracks all orders in range)
    const st = order.orderStatus || 'PENDING';
    const currentStatusEntry = statusDistMap.get(st) || { status: st, count: 0, amount: 0 };
    currentStatusEntry.count += 1;
    currentStatusEntry.amount = moneyUtils.addMoney(currentStatusEntry.amount, order.grandTotal || order.total || 0);
    statusDistMap.set(st, currentStatusEntry);

    if (!isQualifyingPaidSale(order)) return;

    const dateKey = new Date(order.createdAt).toISOString().split('T')[0];
    const monthKey = dateKey.slice(0, 7); // YYYY-MM

    if (!monthlyTrendMap.has(monthKey)) {
      monthlyTrendMap.set(monthKey, {
        month: monthKey,
        totalSales: 0,
        vendorSales: 0,
        adminSales: 0,
        ordersCount: 0,
      });
    }

    const dailyEntry = dailyTrendMap.get(dateKey) || {
      date: dateKey,
      totalSales: 0,
      vendorSales: 0,
      adminSales: 0,
      ordersCount: 0,
      unitsSold: 0,
    };
    const monthlyEntry = monthlyTrendMap.get(monthKey);

    dailyEntry.ordersCount += 1;
    monthlyEntry.ordersCount += 1;

    let hasVendorItem = false;
    let hasAdminItem = false;

    order.items?.forEach((item) => {
      const allocated = allocateLineItem(order, item);
      dailyEntry.unitsSold += allocated.quantity;
      dailyEntry.totalSales = moneyUtils.addMoney(dailyEntry.totalSales, allocated.finalAmount);
      monthlyEntry.totalSales = moneyUtils.addMoney(monthlyEntry.totalSales, allocated.finalAmount);

      if (allocated.isVendor) {
        hasVendorItem = true;
        dailyEntry.vendorSales = moneyUtils.addMoney(dailyEntry.vendorSales, allocated.finalAmount);
        monthlyEntry.vendorSales = moneyUtils.addMoney(monthlyEntry.vendorSales, allocated.finalAmount);
        totalVendorSales = moneyUtils.addMoney(totalVendorSales, allocated.finalAmount);

        const vName = allocated.sellerName;
        vendorDistMap.set(vName, moneyUtils.addMoney(vendorDistMap.get(vName) || 0, allocated.finalAmount));
      } else {
        hasAdminItem = true;
        dailyEntry.adminSales = moneyUtils.addMoney(dailyEntry.adminSales, allocated.finalAmount);
        monthlyEntry.adminSales = moneyUtils.addMoney(monthlyEntry.adminSales, allocated.finalAmount);
        totalAdminSales = moneyUtils.addMoney(totalAdminSales, allocated.finalAmount);
      }
    });

    if (hasVendorItem) totalVendorOrders += 1;
    if (hasAdminItem) totalAdminOrders += 1;

    dailyTrendMap.set(dateKey, dailyEntry);
  });

  const dailyTrends = Array.from(dailyTrendMap.values());
  const monthlyTrends = Array.from(monthlyTrendMap.values()).sort((a, b) => a.month.localeCompare(b.month));

  const totalQualifying = moneyUtils.addMoney(totalVendorSales, totalAdminSales);
  const vendorDistribution = Array.from(vendorDistMap.entries()).map(([name, value]) => ({
    name,
    value,
    percentage: totalQualifying > 0 ? Number(((value / totalQualifying) * 100).toFixed(1)) : 0,
  }));

  const orderStatusDistribution = Array.from(statusDistMap.values());

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        dailyTrends,
        monthlyTrends,
        vendorDistribution,
        orderStatusDistribution,
        channelDistribution: {
          vendorSales: totalVendorSales,
          adminSales: totalAdminSales,
          vendorOrders: totalVendorOrders,
          adminOrders: totalAdminOrders,
          totalSales: totalQualifying,
        },
      },
      'Sales trend analytics retrieved'
    )
  );
});

// =========================================================================
// 6. GET ORDER DETAILS (Inspector Modal with Mixed Seller Line Items)
// =========================================================================
export const getSalesOrderDetails = asyncWrapper(async (req, res) => {
  const { orderId } = req.params;

  let order = null;
  if (mongoose.Types.ObjectId.isValid(orderId)) {
    order = await Order.findById(orderId)
      .populate('userId', 'name email phone role address')
      .populate('items.productId', 'name sku images price categoryId')
      .populate('items.vendorId', 'storeName slug phone email userId')
      .lean();
  }

  if (!order) {
    order = await Order.findOne({
      $or: [{ orderNumber: orderId }, { publicOrderId: orderId }],
    })
      .populate('userId', 'name email phone role address')
      .populate('items.productId', 'name sku images price categoryId')
      .populate('items.vendorId', 'storeName slug phone email userId')
      .lean();
  }

  if (!order) {
    throw new ApiError(404, 'Order not found');
  }

  // Look up payment record if available
  const payment = await Payment.findOne({
    $or: [{ orderId: order._id }, { razorpayOrderId: order.paymentId }],
  }).lean();

  const vendorItems = [];
  const adminItems = [];

  let vendorSubtotal = 0;
  let adminSubtotal = 0;

  order.items?.forEach((item) => {
    const allocated = allocateLineItem(order, item);
    if (allocated.isVendor) {
      vendorItems.push(allocated);
      vendorSubtotal = moneyUtils.addMoney(vendorSubtotal, allocated.finalAmount);
    } else {
      adminItems.push(allocated);
      adminSubtotal = moneyUtils.addMoney(adminSubtotal, allocated.finalAmount);
    }
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        order,
        payment,
        vendorItems,
        adminItems,
        vendorSubtotal,
        adminSubtotal,
        isMixedSellerOrder: vendorItems.length > 0 && adminItems.length > 0,
      },
      'Order details retrieved successfully'
    )
  );
});

// =========================================================================
// 7. GET CUSTOMER PURCHASE HISTORY
// =========================================================================
export const getCustomerPurchaseHistory = asyncWrapper(async (req, res) => {
  const { customerId } = req.params;

  const customer = await User.findById(customerId).select('name email phone role createdAt').lean();
  if (!customer) {
    throw new ApiError(404, 'Customer not found');
  }

  const orders = await Order.find({ userId: customerId })
    .populate('items.vendorId', 'storeName slug')
    .sort({ createdAt: -1 })
    .lean();

  let totalSpent = 0;
  let totalOrdersCount = orders.length;
  let completedOrdersCount = 0;

  const history = orders.map((order) => {
    const isPaid = isQualifyingPaidSale(order);
    if (isPaid) {
      completedOrdersCount += 1;
      totalSpent = moneyUtils.addMoney(totalSpent, order.grandTotal || order.total || 0);
    }

    const items = order.items?.map((item) => allocateLineItem(order, item)) || [];

    return {
      _id: order._id,
      orderNumber: order.orderNumber,
      publicOrderId: order.publicOrderId,
      createdAt: order.createdAt,
      grandTotal: order.grandTotal || order.total || 0,
      paymentStatus: order.paymentStatus,
      orderStatus: order.orderStatus,
      paymentMethod: order.paymentMethod,
      itemsCount: items.reduce((sum, it) => sum + it.quantity, 0),
      items,
    };
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        customer,
        metrics: {
          totalOrdersCount,
          completedOrdersCount,
          totalSpent,
        },
        orders: history,
      },
      'Customer purchase history retrieved'
    )
  );
});

// =========================================================================
// 8. EXPORT SALES CSV
// =========================================================================
export const exportSalesCsv = asyncWrapper(async (req, res) => {
  const {
    range = 'THIS_MONTH',
    startDate,
    endDate,
    channel = 'ALL',
    paymentStatus = 'ALL',
    orderStatus = 'ALL',
    vendorId = '',
    format = 'line-items', // 'line-items' | 'orders' | 'sellers' | 'products'
  } = req.query;

  const { start, end } = parseDateRange(range, startDate, endDate);
  const query = { createdAt: { $gte: start, $lte: end } };
  if (paymentStatus && paymentStatus !== 'ALL') query.paymentStatus = paymentStatus.toUpperCase();
  if (orderStatus && orderStatus !== 'ALL') query.orderStatus = orderStatus.toUpperCase();
  if (vendorId && mongoose.Types.ObjectId.isValid(vendorId)) query['items.vendorId'] = vendorId;

  const orders = await Order.find(query)
    .populate('userId', 'name email phone')
    .populate('items.vendorId', 'storeName slug phone email')
    .sort({ createdAt: -1 })
    .lean();

  let csvContent = '';

  if (format === 'orders') {
    csvContent = '\uFEFFOrder ID,Customer Name,Seller Name,Order Date,Total Number of Products,Total Product Sales Amount (INR),Platform Fee Percentage (%),Platform Fee Amount (INR),Remaining Amount After Platform Fee (INR),Product Commission Percentage (%),Product Commission Amount (INR),Total Super Admin Commission (INR),Seller Net Earnings (INR),Order Payment Status,Order Status\n';
    let tProds = 0, tSales = 0, tPF = 0, tRem = 0, tPC = 0, tSA = 0, tSeller = 0;
    orders.forEach((order) => {
      const s = resolveOrderCommissionSummary(order);
      const sellers = Array.from(new Set((order.items || []).map((it) => (it.vendorId?.storeName || ADMIN_STORE_NAME)))).join(' | ');
      const isCancelledOrRefunded = order.orderStatus === 'CANCELLED' || order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';
      if (!isCancelledOrRefunded) {
        tProds += s.totalProductsCount || 0;
        tSales = moneyUtils.addMoney(tSales, s.totalSalesAmount || 0);
        tPF = moneyUtils.addMoney(tPF, s.platformFeeAmount || 0);
        tRem = moneyUtils.addMoney(tRem, s.remainingAfterPlatformFee || 0);
        tPC = moneyUtils.addMoney(tPC, s.productCommissionAmount || 0);
        tSA = moneyUtils.addMoney(tSA, s.totalSuperAdminCommission || 0);
        tSeller = moneyUtils.addMoney(tSeller, s.sellerNetEarnings || 0);
      }
      const row = [
        `"${order.orderNumber || ''}"`,
        `"${String(order.userId?.name || 'Guest').replace(/"/g, '""')}"`,
        `"${String(sellers || ADMIN_STORE_NAME).replace(/"/g, '""')}"`,
        `"${new Date(order.createdAt).toISOString()}"`,
        s.totalProductsCount || 0,
        s.totalSalesAmount || 0,
        `"${s.platformFeeRate ?? 0}%"`,
        s.platformFeeAmount || 0,
        s.remainingAfterPlatformFee || 0,
        `"${s.productCommissionRate || 0}%"`,
        s.productCommissionAmount || 0,
        s.totalSuperAdminCommission || 0,
        s.sellerNetEarnings || 0,
        `"${order.paymentStatus || ''}"`,
        `"${order.orderStatus || ''}"`,
      ];
      csvContent += row.join(',') + '\n';
    });
    csvContent += `"TOTALS","","","",${tProds},${tSales.toFixed(2)},"0%",${tPF.toFixed(2)},${tRem.toFixed(2)},"Dynamic",${tPC.toFixed(2)},${tSA.toFixed(2)},${tSeller.toFixed(2)},"",""\n`;
  } else if (format === 'sellers') {
    // Seller summaries export
    csvContent = 'Seller Type,Seller / Store Name,Total Units Sold,Gross Sales (INR),Discounts (INR),Taxes (INR),Shipping (INR),Net Sales (INR)\n';
    // Calculate via aggregation
    const sellerMap = new Map();
    orders.forEach((order) => {
      if (!isQualifyingPaidSale(order)) return;
      order.items?.forEach((item) => {
        const allocated = allocateLineItem(order, item);
        if (channel === 'VENDOR' && !allocated.isVendor) return;
        if (channel === 'ADMIN' && allocated.isVendor) return;
        const sKey = allocated.sellerName;
        const entry = sellerMap.get(sKey) || {
          sellerType: allocated.sellerType,
          sellerName: allocated.sellerName,
          units: 0,
          gross: 0,
          discount: 0,
          tax: 0,
          shipping: 0,
          net: 0,
        };
        entry.units += allocated.quantity;
        entry.gross = moneyUtils.addMoney(entry.gross, allocated.lineTotal);
        entry.discount = moneyUtils.addMoney(entry.discount, allocated.discount);
        entry.tax = moneyUtils.addMoney(entry.tax, allocated.tax);
        entry.shipping = moneyUtils.addMoney(entry.shipping, allocated.shipping);
        entry.net = moneyUtils.addMoney(entry.net, allocated.finalAmount);
        sellerMap.set(sKey, entry);
      });
    });

    Array.from(sellerMap.values()).forEach((s) => {
      csvContent += `"${s.sellerType}","${String(s.sellerName || '').replace(/"/g, '""')}",${s.units},${s.gross},${s.discount},${s.tax},${s.shipping},${s.net}\n`;
    });
  } else if (format === 'products') {
    csvContent = '\uFEFFProduct Name,SKU,Seller Type,Seller / Vendor Name,Units Sold,Product Fee / Unit Price (INR),Total Product Amount (INR),Commission Rate (%),6% Commission Total (INR),Paid Commission Collected (INR),Pending Commission (INR),Vendor Net 94% (INR)\n';
    const prodMap = new Map();
    orders.forEach((order) => {
      const isCancelled = order.orderStatus === 'CANCELLED';
      const isRefunded = order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';
      if (isCancelled || isRefunded) return;
      const isPaid = isQualifyingPaidSale(order);

      order.items?.forEach((item) => {
        const allocated = allocateLineItem(order, item);
        if (channel === 'VENDOR' && !allocated.isVendor) return;
        if (channel === 'ADMIN' && allocated.isVendor) return;

        const pKey = allocated.productId ? allocated.productId.toString() : allocated.productName;
        const entry = prodMap.get(pKey) || {
          productName: allocated.productName,
          sku: allocated.sku,
          sellerType: allocated.sellerType,
          sellerName: allocated.sellerName,
          unitPrice: allocated.unitPrice,
          units: 0,
          gross: 0,
          commTotal: 0,
          paidComm: 0,
          pendingComm: 0,
          vendorNet: 0,
        };
        entry.units += allocated.quantity;
        entry.gross = moneyUtils.addMoney(entry.gross, allocated.lineTotal);
        entry.commTotal = moneyUtils.addMoney(entry.commTotal, allocated.commissionAmount);
        entry.vendorNet = moneyUtils.addMoney(entry.vendorNet, allocated.vendorNetAmount);
        if (isPaid) {
          entry.paidComm = moneyUtils.addMoney(entry.paidComm, allocated.commissionAmount);
        } else {
          entry.pendingComm = moneyUtils.addMoney(entry.pendingComm, allocated.commissionAmount);
        }
        prodMap.set(pKey, entry);
      });
    });

    let tUnits = 0, tGross = 0, tComm = 0, tPaidComm = 0, tPendComm = 0, tVendor = 0;
    Array.from(prodMap.values()).forEach((p) => {
      tUnits += p.units;
      tGross = moneyUtils.addMoney(tGross, p.gross);
      tComm = moneyUtils.addMoney(tComm, p.commTotal);
      tPaidComm = moneyUtils.addMoney(tPaidComm, p.paidComm);
      tPendComm = moneyUtils.addMoney(tPendComm, p.pendingComm);
      tVendor = moneyUtils.addMoney(tVendor, p.vendorNet);
      const effRate = p.gross > 0 ? Number(((p.commTotal / p.gross) * 100).toFixed(2)) : 6;
      csvContent += `"${String(p.productName).replace(/"/g, '""')}","${p.sku}","${p.sellerType}","${String(p.sellerName).replace(/"/g, '""')}",${p.units},${p.unitPrice},${p.gross},"${effRate}%",${p.commTotal},${p.paidComm},${p.pendingComm},${p.vendorNet}\n`;
    });
    const prodTotalRate = tGross > 0 ? `${((tComm / tGross) * 100).toFixed(2)}%` : '0%';
    csvContent += `"TOTALS","${prodMap.size} products","","",${tUnits},"",${tGross.toFixed(2)},"${prodTotalRate}",${tComm.toFixed(2)},${tPaidComm.toFixed(2)},${tPendComm.toFixed(2)},${tVendor.toFixed(2)}\n`;
  } else {
    // Default: Detailed line-items with Product Fee & 6% Commission
    csvContent = '\uFEFFOrder ID,Order Date,Vendor / Seller,Product Name,SKU,Qty,Product Fee / Unit Price (INR),Total Product Amount (INR),Commission Rate (%),6% Commission (INR),Vendor Net 94% (INR),Payment Status,Order Status\n';
    let tQty = 0, tGross = 0, tComm = 0, tVendor = 0;
    orders.forEach((order) => {
      if (order.orderStatus === 'CANCELLED' || order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED') return;
      order.items?.forEach((item) => {
        const allocated = allocateLineItem(order, item);

        if (channel === 'VENDOR' && !allocated.isVendor) return;
        if (channel === 'ADMIN' && allocated.isVendor) return;

        tQty += allocated.quantity;
        tGross = moneyUtils.addMoney(tGross, allocated.lineTotal);
        tComm = moneyUtils.addMoney(tComm, allocated.commissionAmount);
        tVendor = moneyUtils.addMoney(tVendor, allocated.vendorNetAmount);

        const row = [
          `"${order.orderNumber || ''}"`,
          `"${new Date(order.createdAt).toISOString()}"`,
          `"${(allocated.sellerName || '').replace(/"/g, '""')}"`,
          `"${(allocated.productName || '').replace(/"/g, '""')}"`,
          `"${allocated.sku || ''}"`,
          allocated.quantity,
          allocated.unitPrice,
          allocated.lineTotal,
          `"${allocated.commissionRate ?? 6}%"`,
          allocated.commissionAmount,
          allocated.vendorNetAmount,
          `"${order.paymentStatus || ''}"`,
          `"${order.orderStatus || ''}"`,
        ];
        csvContent += row.join(',') + '\n';
      });
    });
    const lineTotalRate = tGross > 0 ? `${((tComm / tGross) * 100).toFixed(2)}%` : '0%';
    csvContent += `"TOTALS","","","","",${tQty},"",${tGross.toFixed(2)},"${lineTotalRate}",${tComm.toFixed(2)},${tVendor.toFixed(2)},"",""\n`;
  }

  const filename = `baapoo_mart_sales_${format}_${range.toLowerCase()}_${Date.now()}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.status(200).send(csvContent);
});

const buildSalesCommissionWorkbookData = async ({ range = 'TODAY', startDate, endDate, channel = 'ALL', paymentStatus = 'ALL', orderStatus = 'ALL', vendorId = '' }) => {
  const { start, end } = parseDateRange(range, startDate, endDate);
  const query = { createdAt: { $gte: start, $lte: end } };
  if (paymentStatus && paymentStatus !== 'ALL') query.paymentStatus = paymentStatus.toUpperCase();
  if (orderStatus && orderStatus !== 'ALL') query.orderStatus = orderStatus.toUpperCase();
  if (vendorId && mongoose.Types.ObjectId.isValid(vendorId)) query['items.vendorId'] = vendorId;

  const orders = await Order.find(query)
    .populate('userId', 'name email phone')
    .populate('items.vendorId', 'storeName slug')
    .sort({ createdAt: -1 })
    .lean();

  const prodMap = new Map();
  const vendorMap = new Map();
  const transactions = [];
  const orderSummaries = [];

  orders.forEach((order) => {
    const isCancelled = order.orderStatus === 'CANCELLED';
    const isRefunded = order.paymentStatus === 'REFUNDED' || order.orderStatus === 'REFUNDED';
    if (isCancelled || isRefunded) return;
    const isPaid = isQualifyingPaidSale(order);
    const ordSummary = resolveOrderCommissionSummary(order);
    const sellersSet = new Set();

    order.items?.forEach((item) => {
      const allocated = allocateLineItem(order, item, ordSummary);
      if (channel === 'VENDOR' && !allocated.isVendor) return;
      if (channel === 'ADMIN' && allocated.isVendor) return;
      sellersSet.add(allocated.sellerName);

      transactions.push({
        orderNumber: order.orderNumber,
        orderDate: order.createdAt,
        vendorName: allocated.sellerName,
        productName: allocated.productName,
        sku: allocated.sku,
        quantity: allocated.quantity,
        unitPrice: allocated.unitPrice,
        eligibleSaleAmount: allocated.lineTotal,
        platformFeeAmount: allocated.platformFeeAmount,
        productCommissionRate: allocated.productCommissionRate,
        productCommissionAmount: allocated.productCommissionAmount,
        commissionRate: allocated.commissionRate,
        platformCommission: allocated.commissionAmount,
        vendorShare: allocated.vendorNetAmount,
        paymentStatus: order.paymentStatus,
        deliveryStatus: order.orderStatus,
      });

      const pKey = allocated.productId ? allocated.productId.toString() : allocated.productName;
      if (!prodMap.has(pKey)) {
        prodMap.set(pKey, {
          productName: allocated.productName,
          sku: allocated.sku,
          vendorName: allocated.sellerName,
          unitPrice: allocated.unitPrice,
          totalUnitsSold: 0,
          grossSales: 0,
          commissionRate: allocated.commissionRate,
          platformCommission: 0,
          paidCommission: 0,
          pendingCommission: 0,
          vendorProceeds: 0,
        });
      }
      const pRec = prodMap.get(pKey);
      pRec.totalUnitsSold += allocated.quantity;
      pRec.grossSales = moneyUtils.addMoney(pRec.grossSales, allocated.lineTotal);
      pRec.platformCommission = moneyUtils.addMoney(pRec.platformCommission, allocated.commissionAmount);
      pRec.vendorProceeds = moneyUtils.addMoney(pRec.vendorProceeds, allocated.vendorNetAmount);
      if (isPaid) pRec.paidCommission = moneyUtils.addMoney(pRec.paidCommission, allocated.commissionAmount);
      else pRec.pendingCommission = moneyUtils.addMoney(pRec.pendingCommission, allocated.commissionAmount);

      const vKey = allocated.sellerName;
      if (!vendorMap.has(vKey)) {
        vendorMap.set(vKey, {
          storeName: allocated.sellerName,
          totalOrders: new Set(),
          totalUnits: 0,
          grossSales: 0,
          platformCommissionTotal: 0,
          paidCommission: 0,
          pendingCommission: 0,
          vendorEarningsTotal: 0,
        });
      }
      const vRec = vendorMap.get(vKey);
      vRec.totalOrders.add(order._id.toString());
      vRec.totalUnits += allocated.quantity;
      vRec.grossSales = moneyUtils.addMoney(vRec.grossSales, allocated.lineTotal);
      vRec.platformCommissionTotal = moneyUtils.addMoney(vRec.platformCommissionTotal, allocated.commissionAmount);
      vRec.vendorEarningsTotal = moneyUtils.addMoney(vRec.vendorEarningsTotal, allocated.vendorNetAmount);
      if (isPaid) vRec.paidCommission = moneyUtils.addMoney(vRec.paidCommission, allocated.commissionAmount);
      else vRec.pendingCommission = moneyUtils.addMoney(vRec.pendingCommission, allocated.commissionAmount);
    });

    if (sellersSet.size > 0) {
      orderSummaries.push({
        orderNumber: order.orderNumber,
        customerName: order.userId?.name || 'Guest',
        sellerName: Array.from(sellersSet).join(', '),
        orderDate: order.createdAt,
        totalProductsCount: ordSummary.totalProductsCount,
        totalSalesAmount: ordSummary.totalSalesAmount,
        platformFeeRate: ordSummary.platformFeeRate,
        platformFeeAmount: ordSummary.platformFeeAmount,
        remainingAfterPlatformFee: ordSummary.remainingAfterPlatformFee,
        productCommissionRate: ordSummary.productCommissionRate,
        productCommissionAmount: ordSummary.productCommissionAmount,
        totalSuperAdminCommission: ordSummary.totalSuperAdminCommission,
        sellerNetEarnings: ordSummary.sellerNetEarnings,
        paymentStatus: order.paymentStatus,
      });
    }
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

  const products = Array.from(prodMap.values()).sort((a, b) => b.grossSales - a.grossSales);
  const vendors = Array.from(vendorMap.values()).map((v) => ({ ...v, totalOrders: v.totalOrders.size }));

  const productTotals = products.reduce(
    (acc, p) => {
      acc.totalUnitsSold += p.totalUnitsSold;
      acc.grossSales = moneyUtils.addMoney(acc.grossSales, p.grossSales);
      acc.platformCommission = moneyUtils.addMoney(acc.platformCommission, p.platformCommission);
      acc.paidCommission = moneyUtils.addMoney(acc.paidCommission, p.paidCommission);
      acc.pendingCommission = moneyUtils.addMoney(acc.pendingCommission, p.pendingCommission);
      acc.vendorProceeds = moneyUtils.addMoney(acc.vendorProceeds, p.vendorProceeds);
      return acc;
    },
    { totalUnitsSold: 0, grossSales: 0, platformCommission: 0, paidCommission: 0, pendingCommission: 0, vendorProceeds: 0 }
  );

  const transactionTotals = transactions.reduce(
    (acc, t) => {
      acc.count += 1;
      acc.totalUnits += t.quantity;
      acc.totalSaleAmount = moneyUtils.addMoney(acc.totalSaleAmount, t.eligibleSaleAmount);
      acc.totalPlatformCommission = moneyUtils.addMoney(acc.totalPlatformCommission, t.platformCommission);
      acc.totalVendorShare = moneyUtils.addMoney(acc.totalVendorShare, t.vendorShare);
      return acc;
    },
    { count: 0, totalUnits: 0, totalSaleAmount: 0, totalPlatformCommission: 0, totalVendorShare: 0 }
  );

  const vendorTotals = vendors.reduce(
    (acc, v) => {
      acc.totalOrders += v.totalOrders;
      acc.totalUnits += v.totalUnits;
      acc.grossSales = moneyUtils.addMoney(acc.grossSales, v.grossSales);
      acc.platformCommissionTotal = moneyUtils.addMoney(acc.platformCommissionTotal, v.platformCommissionTotal);
      acc.paidCommission = moneyUtils.addMoney(acc.paidCommission, v.paidCommission);
      acc.pendingCommission = moneyUtils.addMoney(acc.pendingCommission, v.pendingCommission);
      acc.vendorEarningsTotal = moneyUtils.addMoney(acc.vendorEarningsTotal, v.vendorEarningsTotal);
      return acc;
    },
    { totalOrders: 0, totalUnits: 0, grossSales: 0, platformCommissionTotal: 0, paidCommission: 0, pendingCommission: 0, vendorEarningsTotal: 0 }
  );

  return {
    range,
    startDate: start,
    endDate: end,
    generatedAt: new Date().toISOString(),
    orderSummaries,
    orderTotals,
    products,
    productTotals,
    transactions,
    transactionTotals,
    vendors,
    vendorTotals,
  };
};

export const getSalesCommissionWorkbook = asyncWrapper(async (req, res) => {
  const workbook = await buildSalesCommissionWorkbookData(req.query);
  return res.status(200).json(new ApiResponse(200, workbook, 'Sales commission workbook retrieved'));
});

export const exportSalesExcel = asyncWrapper(async (req, res) => {
  const workbook = await buildSalesCommissionWorkbookData(req.query);
  const xml = buildCommissionSpreadsheetML(workbook);
  const rangeSlug = String(req.query.range || 'TODAY').toLowerCase().replace(/[^a-z0-9_]/g, '_');

  res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="baapoo_mart_sales_commission_${rangeSlug}_${Date.now()}.xls"`);
  return res.status(200).send(`\uFEFF${xml}`);
});

export const getIdleCustomers = asyncWrapper(async (req, res) => {
  const { days = 30, search = '', page = 1, limit = 50 } = req.query;
  const result = await idleCustomerService.getIdleCustomers({ days, search, page, limit });
  return res.status(200).json(new ApiResponse(200, result, 'Idle customers retrieved successfully'));
});

export const triggerSuperAdminIdleAlert = asyncWrapper(async (req, res) => {
  const { days = 30, force = true } = req.body || {};
  const result = await idleCustomerService.notifySuperAdminsIdleCustomers({ days, force: Boolean(force) });
  return res.status(200).json(new ApiResponse(200, result, 'Super Admin idle customer notification processed'));
});

export const sendIdleCustomerReminder = asyncWrapper(async (req, res) => {
  const { customerIds = [], days = 30, title = '', message = '' } = req.body || {};
  const result = await idleCustomerService.notifyIdleCustomers({ customerIds, days, title, message });
  return res.status(200).json(new ApiResponse(200, result, 'Reminder notification sent to idle customer(s)'));
});
