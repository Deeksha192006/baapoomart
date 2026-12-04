import { settlementService } from '../services/settlementService.js';

/**
 * Automatically splits matured vendor earnings (delivered >= 7 days ago) from Super Admin
 * into queued vendor payout batches.
 */
export const runSevenDaySettlementJob = async () => {
  console.log(`[${new Date().toISOString()}] [JOB:SevenDaySettlement] Checking for matured 7-day settlements...`);
  try {
    const result = await settlementService.processEligibleSettlements(null, 'SYSTEM_CRON');
    console.log(`[JOB:SevenDaySettlement] Completed: ${result.message} (Vendors: ${result.processedCount}, Amount: ₹${result.totalAmount || 0})`);
    return result;
  } catch (err) {
    console.error('[JOB:SevenDaySettlement] Error:', err.message);
  }
};
