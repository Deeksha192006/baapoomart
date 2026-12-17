import { settlementService } from '../services/settlementService.js';

/**
 * Automatically settles matured vendor earnings (delivered >= 15 days ago) directly
 * to vendors without requiring manual withdrawal requests or Super Admin approval.
 */
export const runSevenDaySettlementJob = async () => {
  console.log(`[${new Date().toISOString()}] [JOB:15DaySettlement] Checking for matured 15-day settlements...`);
  try {
    const result = await settlementService.processEligibleSettlements(null, 'SYSTEM_CRON');
    console.log(`[JOB:15DaySettlement] Completed: ${result.message} (Vendors: ${result.processedCount}, Amount: ₹${result.totalAmount || 0})`);
    return result;
  } catch (err) {
    console.error('[JOB:15DaySettlement] Error:', err.message);
    throw err;
  }
};

export const runFifteenDaySettlementJob = runSevenDaySettlementJob;
