import { VendorLedger } from '../models/VendorLedger.js';
import { VendorSettlement } from '../models/VendorSettlement.js';
import { Vendor } from '../models/Vendor.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncWrapper } from '../utils/asyncWrapper.js';
import { parseDateRange } from './adminController.js';
import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';

export const getVendorStatement = asyncWrapper(async (req, res) => {
  const { startDate, endDate } = parseDateRange(req.query);
  let vendor = await Vendor.findOne({ userId: req.user._id });
  if (!vendor && (req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN')) {
    vendor = await Vendor.findOne();
  }
  if (!vendor) {
    return res.status(200).json(new ApiResponse(200, {
      period: { start: startDate, end: endDate },
      openingBalance: 0,
      sales: 0,
      commission: 0,
      deductions: 0,
      payouts: 0,
      totalEarned: 0,
      pendingSettlementAmount: 0,
      nextAutoPayoutDate: null,
      settlementCycleDays: 15,
      closingBalance: 0,
      walletBalance: 0,
      transactions: [],
      settlements: [],
    }, 'Vendor statement retrieved'));
  }

  // Opening balance is the balance snapshot of the LAST ledger entry BEFORE startDate
  const lastEntryBeforeStart = await VendorLedger.findOne({
    vendorId: vendor._id,
    createdAt: { $lt: startDate }
  }).sort({ createdAt: -1 });
  const openingBalance = lastEntryBeforeStart ? lastEntryBeforeStart.balanceSnapshot : 0;

  // Transactions within period
  const transactions = await VendorLedger.find({
    vendorId: vendor._id,
    createdAt: { $gte: startDate, $lte: endDate }
  }).sort({ createdAt: 1 });

  // Settlements within period
  const settlements = await VendorSettlement.find({
    vendorId: vendor._id,
    createdAt: { $gte: startDate, $lte: endDate }
  }).populate('suborderId', 'subOrderNumber itemsSubtotal grandTotal').sort({ createdAt: -1 }).lean();

  let sales = 0;
  let commission = 0;
  let deductions = 0;
  let payouts = 0;
  let totalEarned = 0;
  let pendingSettlementAmount = 0;
  let nextAutoPayoutDate = null;

  settlements.forEach((s) => {
    sales += (s.grossAmount || 0);
    commission += (s.platformCommission || 0);
    if (!['CANCELLED', 'REVERSED', 'REFUNDED'].includes(s.status)) {
      totalEarned += (s.netPayable || 0);
    }
    if (s.status === 'PAID') {
      payouts += (s.netPayable || 0);
    } else if (['ELIGIBLE', 'PENDING_DELIVERY', 'PROCESSING'].includes(s.status)) {
      pendingSettlementAmount += (s.netPayable || 0);
      if (s.eligibleAt && (!nextAutoPayoutDate || new Date(s.eligibleAt) < new Date(nextAutoPayoutDate))) {
        nextAutoPayoutDate = s.eligibleAt;
      }
    }
  });

  // Fallback to ledger if settlements are empty
  if (sales === 0) {
    transactions.forEach(t => {
      if (t.transactionType === 'SALE') {
        sales += t.credit;
      } else if (t.transactionType === 'SALE_EARNED') {
        const grossEst = Math.round((t.credit / 0.95) * 100) / 100;
        sales += grossEst;
        commission += Math.round((grossEst - t.credit) * 100) / 100;
        totalEarned += t.credit;
      } else if (t.transactionType === 'PLATFORM_COMMISSION' || t.transactionType === 'NETWORK_COMMISSION') {
        commission += t.debit;
      } else if (t.transactionType === 'PAYOUT') {
        payouts += t.debit;
      } else if (t.transactionType === 'ADJUSTMENT') {
        if (t.debit > 0) deductions += t.debit;
        if (t.credit > 0) sales += t.credit;
      }
    });
  }

  // Fallback to vendor profile totalSales if still 0
  if (sales === 0 && vendor.totalSales > 0) {
    sales = vendor.totalSales;
    commission = Math.round(vendor.totalSales * 0.05 * 100) / 100;
    totalEarned = Math.round((sales - commission) * 100) / 100;
  }

  const closingBalance = vendor.balance !== undefined ? vendor.balance : (transactions.length > 0 ? transactions[transactions.length - 1].balanceSnapshot : openingBalance);
  if (totalEarned === 0 && (closingBalance > 0 || payouts > 0)) {
    totalEarned = Math.round((closingBalance + payouts) * 100) / 100;
  }

  const statement = {
    period: { start: startDate, end: endDate },
    openingBalance,
    sales,
    commission,
    deductions,
    payouts,
    totalEarned,
    pendingSettlementAmount,
    nextAutoPayoutDate,
    settlementCycleDays: 15,
    closingBalance,
    walletBalance: closingBalance,
    transactions,
    settlements,
  };

  return res.status(200).json(new ApiResponse(200, statement, 'Vendor statement retrieved'));
});

export const getVendorSettlements = asyncWrapper(async (req, res) => {
  let vendor = await Vendor.findOne({ userId: req.user._id });
  if (!vendor && (req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN')) {
    vendor = await Vendor.findOne();
  }
  if (!vendor) {
    return res.status(200).json(new ApiResponse(200, {
      settlements: [],
      page: 1,
      pages: 1,
      total: 0,
    }, 'Vendor settlements retrieved'));
  }

  const { status, page = 1, limit = 20 } = req.query;
  const query = { vendorId: vendor._id };
  if (status) query.status = status;

  const skip = (page - 1) * limit;
  const settlements = await VendorSettlement.find(query)
    .populate('suborderId', 'subOrderNumber itemsSubtotal')
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(parseInt(limit));
  
  const total = await VendorSettlement.countDocuments(query);

  return res.status(200).json(new ApiResponse(200, {
    settlements,
    page: parseInt(page),
    pages: Math.ceil(total / limit),
    total
  }, 'Vendor settlements retrieved'));
});
