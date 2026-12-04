import { VendorSettlement } from '../models/VendorSettlement.js';
import { VendorWithdrawal } from '../models/VendorWithdrawal.js';
import { VendorLedger } from '../models/VendorLedger.js';
import { Vendor } from '../models/Vendor.js';
import { VendorBankAccount } from '../models/VendorBankAccount.js';
import { AuditLog } from '../models/AuditLog.js';
import { moneyUtils } from '../utils/moneyUtils.js';

export const settlementService = {
  /**
   * Groups all delivered settlements whose 7-day holding period (eligibleAt <= now)
   * has elapsed and queues a payout withdrawal batch per vendor for Super Admin disbursement.
   */
  async processEligibleSettlements(adminUserId = null, adminIp = 'SYSTEM_CRON') {
    const now = new Date();
    const candidateSettlements = await VendorSettlement.find({
      status: 'ELIGIBLE',
      eligibleAt: { $lte: now },
    }).populate('suborderId');

    // Filter out settlements affected by cancellation, return, or refund
    const eligibleSettlements = candidateSettlements.filter((st) => {
      const suborder = st.suborderId;
      if (suborder && ['CANCELLED', 'RETURNED', 'REFUNDED'].includes(suborder.status)) {
        return false;
      }
      return Number(st.netPayable || 0) > 0;
    });

    if (eligibleSettlements.length === 0) {
      return { message: 'No matured 7-day settlements ready for split yet', processedCount: 0, totalAmount: 0 };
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
    const batchId = `SB-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${Date.now()}`;

    for (const [vendorId, settlements] of Object.entries(vendorGroups)) {
      const totalPayable = moneyUtils.roundMoney(
        settlements.reduce((sum, s) => sum + Number(s.netPayable || 0), 0)
      );
      if (totalPayable <= 0) continue;

      // Atomically reserve balance on Vendor profile so Super Admin payout approval reconciles cleanly
      const updatedVendor = await Vendor.findOneAndUpdate(
        { _id: vendorId, balance: { $gte: totalPayable } },
        {
          $inc: {
            balance: -totalPayable,
            pendingBalance: totalPayable,
          },
        },
        { new: true }
      );

      if (!updatedVendor) {
        console.warn(`[7-Day Settlement] Skipped vendor ${vendorId}: insufficient available balance for ₹${totalPayable}`);
        continue;
      }

      const bank = await VendorBankAccount.findOne({ vendorId });
      const payoutDetails = bank
        ? {
            bankName: bank.bankName || '',
            accountNumber: bank.accountNumberMasked || '',
            ifscCode: bank.ifscCode || '',
            upiId: bank.upiId || '',
          }
        : {};

      const withdrawal = await VendorWithdrawal.create({
        vendorId,
        amount: totalPayable,
        status: 'PENDING',
        payoutDetails,
        adminNotes: `7-Day Settlement Batch ${batchId} (${settlements.length} order${settlements.length > 1 ? 's' : ''})`,
        idempotencyKey: `7DAY-${batchId}-${vendorId}`,
      });

      for (const st of settlements) {
        st.status = 'PROCESSING';
        st.settlementStatus = 'PROCESSING';
        st.payoutReference = withdrawal._id.toString();
        st.notes = `Queued in 7-Day Settlement Batch ${batchId}`;
        await st.save();
      }

      await VendorLedger.create({
        vendorId,
        transactionType: 'WITHDRAWAL_RESERVE',
        credit: 0,
        debit: totalPayable,
        balanceSnapshot: updatedVendor.balance,
        description: `7-Day Automated Split Batch ${batchId} (${settlements.length} delivered order${settlements.length > 1 ? 's' : ''})`,
        referenceId: withdrawal._id.toString(),
      });

      processedCount++;
      totalBatchAmount = moneyUtils.addMoney(totalBatchAmount, totalPayable);
    }

    if (adminUserId && processedCount > 0) {
      await AuditLog.create({
        userId: adminUserId,
        action: 'PROCESS_SETTLEMENT_BATCH',
        entity: 'VendorSettlement',
        entityId: batchId,
        newValue: `Processed 7-day split for ${processedCount} vendor(s) totaling ₹${totalBatchAmount}`,
        ipAddress: adminIp || '',
      }).catch(() => {});
    }

    return {
      message: processedCount > 0
        ? `7-day settlement batch processed for ${processedCount} vendor(s)`
        : 'No vendor batches met reservation eligibility',
      batchId,
      processedCount,
      totalAmount: totalBatchAmount,
    };
  },
};
