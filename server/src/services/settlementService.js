import { VendorSettlement } from '../models/VendorSettlement.js';
import { VendorWithdrawal } from '../models/VendorWithdrawal.js';
import { VendorLedger } from '../models/VendorLedger.js';
import { PlatformLedger } from '../models/PlatformLedger.js';
import { Vendor } from '../models/Vendor.js';
import { VendorOrder } from '../models/VendorOrder.js';
import { Order } from '../models/Order.js';
import { VendorBankAccount } from '../models/VendorBankAccount.js';
import { AuditLog } from '../models/AuditLog.js';
import { notificationService } from './notificationService.js';
import { moneyUtils } from '../utils/moneyUtils.js';

export const settlementService = {
  /**
   * Automatically settles matured vendor earnings whose 15-day holding period (eligibleAt <= now)
   * has elapsed directly to the vendor's registered bank/UPI without requiring vendor withdrawal requests
   * or manual Super Admin approval.
   */
  async processEligibleSettlements(adminUserId = null, adminIp = 'SYSTEM_CRON') {
    const now = new Date();
    const candidateSettlements = await VendorSettlement.find({
      status: 'ELIGIBLE',
      eligibleAt: { $lte: now },
    })
      .limit(500)
      .populate('suborderId')
      .lean();

    // Filter out settlements affected by cancellation, return, or refund
    const eligibleSettlements = candidateSettlements.filter((st) => {
      const suborder = st.suborderId;
      if (suborder && ['CANCELLED', 'RETURNED', 'REFUNDED'].includes(suborder.status)) {
        return false;
      }
      return Number(st.netPayable || 0) > 0;
    });

    if (eligibleSettlements.length === 0) {
      return { message: 'No matured 15-day settlements ready for automatic payout yet', processedCount: 0, totalAmount: 0 };
    }

    // Group matured settlements by vendor
    const vendorGroups = {};
    for (const st of eligibleSettlements) {
      const key = st.vendorId.toString();
      if (!vendorGroups[key]) {
        vendorGroups[key] = [];
      }
      vendorGroups[key].push(st);
    }

    let processedCount = 0;
    let totalBatchAmount = 0;
    const batchId = `AUTO-15D-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${Date.now()}`;

    for (const [vendorId, vendorCandidates] of Object.entries(vendorGroups)) {
      const candidateIds = vendorCandidates.map((s) => s._id);
      // Atomically claim candidate settlements ELIGIBLE -> PROCESSING before debiting vendor balance
      await VendorSettlement.updateMany(
        { _id: { $in: candidateIds }, status: 'ELIGIBLE' },
        { $set: { status: 'PROCESSING', settlementStatus: 'PROCESSING' } }
      );
      const claimedIds = await VendorSettlement.find({ _id: { $in: candidateIds }, status: 'PROCESSING' })
        .select('_id')
        .lean();
      const claimedSet = new Set(claimedIds.map((c) => c._id.toString()));
      const settlements = vendorCandidates.filter((s) => claimedSet.has(s._id.toString()));
      if (settlements.length === 0) continue;

      const totalPayable = moneyUtils.roundMoney(
        settlements.reduce((sum, s) => sum + Number(s.netPayable || 0), 0)
      );
      if (totalPayable <= 0) {
        await VendorSettlement.updateMany(
          { _id: { $in: settlements.map((s) => s._id) }, status: 'PROCESSING' },
          { $set: { status: 'ELIGIBLE', settlementStatus: 'ELIGIBLE' } }
        );
        continue;
      }

      // Atomically settle from vendor wallet balance directly (no pending approval step)
      const updatedVendor = await Vendor.findOneAndUpdate(
        { _id: vendorId, balance: { $gte: totalPayable } },
        {
          $inc: {
            balance: -totalPayable,
          },
        },
        { new: true }
      );

      if (!updatedVendor) {
        await VendorSettlement.updateMany(
          { _id: { $in: settlements.map((s) => s._id) }, status: 'PROCESSING' },
          { $set: { status: 'ELIGIBLE', settlementStatus: 'ELIGIBLE' } }
        );
        console.warn(`[15-Day Auto Settlement] Skipped vendor ${vendorId}: insufficient wallet balance for ₹${totalPayable}`);
        continue;
      }

      const bank = await VendorBankAccount.findOne({ vendorId });
      const payoutDetails = bank
        ? {
            bankName: bank.bankName || '',
            accountNumber: bank.accountNumberMasked || '',
            ifscCode: bank.ifscCode || '',
            upiId: bank.upiId || '',
            accountHolderName: bank.accountHolderName || updatedVendor.storeName || '',
          }
        : {};

      const payoutRef = `${batchId}-${vendorId.slice(-6).toUpperCase()}`;

      const withdrawal = await VendorWithdrawal.create({
        vendorId,
        amount: totalPayable,
        status: 'APPROVED',
        payoutDetails,
        processedBy: adminUserId || null,
        processedAt: now,
        adminNotes: `Automated 15-Day Direct Payout (${settlements.length} delivered order${settlements.length > 1 ? 's' : ''}) — no manual request or approval required`,
        idempotencyKey: `15DAY-${batchId}-${vendorId}`,
      });

      const settlementIds = settlements.map((s) => s._id);
      await VendorSettlement.updateMany(
        { _id: { $in: settlementIds } },
        {
          $set: {
            status: 'PAID',
            settlementStatus: 'PAID',
            paidAt: now,
            payoutReference: payoutRef,
            notes: `Auto-settled on 15-day payout cycle (${payoutRef})`,
          },
        }
      );

      const subIds = settlements
        .map((s) => s.suborderId?._id || s.suborderId)
        .filter(Boolean);
      if (subIds.length > 0) {
        await VendorOrder.updateMany(
          { _id: { $in: subIds } },
          {
            $set: {
              settlementStatus: 'PAID',
              settlementPaidAt: now,
              payoutReference: payoutRef,
            },
          }
        );
      }

      const parentOrderIds = settlements
        .map((s) => s.suborderId?.parentOrderId)
        .filter(Boolean);
      if (parentOrderIds.length > 0) {
        await Order.updateMany(
          { _id: { $in: parentOrderIds }, 'items.vendorId': updatedVendor._id },
          {
            $set: {
              'items.$[elem].settlementStatus': 'PAID',
              'items.$[elem].settlementPaidAt': now,
              'items.$[elem].payoutReference': payoutRef,
            },
          },
          { arrayFilters: [{ 'elem.vendorId': updatedVendor._id }] }
        );
      }

      await VendorLedger.create({
        vendorId,
        transactionType: 'PAYOUT',
        credit: 0,
        debit: totalPayable,
        balanceSnapshot: updatedVendor.balance,
        description: `15-Day Automated Direct Payout ${payoutRef} (${settlements.length} order${settlements.length > 1 ? 's' : ''})`,
        referenceId: withdrawal._id.toString(),
      });

      try {
        const latestPlatform = await PlatformLedger.findOne().sort({ createdAt: -1 });
        const currentBal = latestPlatform?.balanceSnapshot || 0;
        await PlatformLedger.create({
          transactionId: `PL-AUTO15D-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
          type: 'WITHDRAWAL',
          sourceEntityType: 'WITHDRAWAL',
          sourceEntityId: withdrawal._id.toString(),
          credit: 0,
          debit: totalPayable,
          balanceSnapshot: currentBal - totalPayable,
          description: `Automated 15-day vendor payout for ${updatedVendor.storeName} (${payoutRef})`,
          metadata: {
            vendorId: updatedVendor._id,
            batchId,
            payoutRef,
          },
        });
      } catch (plErr) {
        console.warn('[15-Day Auto Settlement] PlatformLedger write skipped:', plErr.message);
      }

      if (updatedVendor.userId) {
        notificationService
          .createNotification(
            {
              userId: updatedVendor.userId,
              title: '15-Day Automated Payout Sent',
              message: `₹${totalPayable.toLocaleString('en-IN')} from your vendor wallet has been automatically settled (${payoutRef}).`,
              type: 'PAYMENT_SUCCESS',
              link: '/vendor/finance',
            },
            { dedupeKey: `${withdrawal._id}:AUTO_15DAY_PAYOUT` }
          )
          .catch(() => {});
      }

      processedCount++;
      totalBatchAmount = moneyUtils.addMoney(totalBatchAmount, totalPayable);
    }

    if (adminUserId && processedCount > 0) {
      await AuditLog.create({
        userId: adminUserId,
        action: 'PROCESS_SETTLEMENT_BATCH',
        entity: 'VendorSettlement',
        entityId: batchId,
        newValue: `Processed automated 15-day direct payout for ${processedCount} vendor(s) totaling ₹${totalBatchAmount}`,
        ipAddress: adminIp || '',
      }).catch(() => {});
    }

    return {
      message: processedCount > 0
        ? `15-day automated payout processed for ${processedCount} vendor(s)`
        : 'No vendor batches met 15-day automatic payout eligibility',
      batchId,
      processedCount,
      totalAmount: totalBatchAmount,
    };
  },
};
