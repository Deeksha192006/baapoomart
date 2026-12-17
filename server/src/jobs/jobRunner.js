import { runSubscriptionExpiryJob } from './subscriptionExpiryJob.js';
import { runFailedSettlementJob } from './failedSettlementJob.js';
import { runSevenDaySettlementJob } from './sevenDaySettlementJob.js';
import { runIdleCustomerNotificationJob } from './idleCustomerNotificationJob.js';

let isSubscriptionExpiryRunning = false;
let isFailedSettlementRunning = false;
let isSevenDaySettlementRunning = false;
let isIdleCustomerRunning = false;

const jobTimers = [];
const jobBootTimeouts = [];

const jobTelemetry = {
  startedAt: null,
  jobs: {
    subscriptionExpiry: { lastRunAt: null, lastStatus: 'IDLE', lastError: null, runs: 0 },
    failedSettlement: { lastRunAt: null, lastStatus: 'IDLE', lastError: null, runs: 0 },
    fifteenDaySettlement: { lastRunAt: null, lastStatus: 'IDLE', lastError: null, runs: 0 },
    idleCustomerAlert: { lastRunAt: null, lastStatus: 'IDLE', lastError: null, runs: 0 },
  },
};

async function runWithTelemetry(key, lockGetter, lockSetter, fn) {
  if (lockGetter()) {
    console.log(`[JobRunner] ${key} is already running. Skipping.`);
    return;
  }
  lockSetter(true);
  const startedAt = new Date().toISOString();
  jobTelemetry.jobs[key].lastRunAt = startedAt;
  jobTelemetry.jobs[key].lastStatus = 'RUNNING';
  try {
    await fn();
    jobTelemetry.jobs[key].lastStatus = 'SUCCESS';
    jobTelemetry.jobs[key].lastError = null;
    jobTelemetry.jobs[key].runs += 1;
  } catch (err) {
    jobTelemetry.jobs[key].lastStatus = 'FAILED';
    jobTelemetry.jobs[key].lastError = err?.message || 'Job execution failed';
    console.error(`[JobRunner] ${key} failed:`, err);
  } finally {
    lockSetter(false);
  }
}

export const startJobs = () => {
  console.log('Initializing scheduled background jobs...');
  jobTelemetry.startedAt = new Date().toISOString();

  const triggerSubscriptionExpiry = () =>
    runWithTelemetry(
      'subscriptionExpiry',
      () => isSubscriptionExpiryRunning,
      (v) => { isSubscriptionExpiryRunning = v; },
      runSubscriptionExpiryJob
    );

  const triggerFailedSettlement = () =>
    runWithTelemetry(
      'failedSettlement',
      () => isFailedSettlementRunning,
      (v) => { isFailedSettlementRunning = v; },
      runFailedSettlementJob
    );

  const triggerFifteenDaySettlement = () =>
    runWithTelemetry(
      'fifteenDaySettlement',
      () => isSevenDaySettlementRunning,
      (v) => { isSevenDaySettlementRunning = v; },
      runSevenDaySettlementJob
    );

  // Run subscription expiry sync every 12 hours
  jobTimers.push(setInterval(triggerSubscriptionExpiry, 12 * 60 * 60 * 1000));

  // Run failed settlement monitor every 12 hours
  jobTimers.push(setInterval(triggerFailedSettlement, 12 * 60 * 60 * 1000));

  // Run 15-day automated vendor settlement payout every 12 hours (plus once 60s after boot)
  jobBootTimeouts.push(setTimeout(triggerFifteenDaySettlement, 60 * 1000));
  jobTimers.push(setInterval(triggerFifteenDaySettlement, 12 * 60 * 60 * 1000));

  const triggerIdleCustomerAlert = () =>
    runWithTelemetry(
      'idleCustomerAlert',
      () => isIdleCustomerRunning,
      (v) => { isIdleCustomerRunning = v; },
      runIdleCustomerNotificationJob
    );

  // Check idle customers (30+ days without ordering) 45s after boot and every 24 hours
  jobBootTimeouts.push(setTimeout(triggerIdleCustomerAlert, 45 * 1000));
  jobTimers.push(setInterval(triggerIdleCustomerAlert, 24 * 60 * 60 * 1000));

  for (const t of [...jobTimers, ...jobBootTimeouts]) {
    if (t && typeof t.unref === 'function') t.unref();
  }
};

export const stopJobs = () => {
  while (jobTimers.length > 0) {
    clearInterval(jobTimers.pop());
  }
  while (jobBootTimeouts.length > 0) {
    clearTimeout(jobBootTimeouts.pop());
  }
  console.log('[JobRunner] Scheduled timers cleared.');
};

export const getJobRunnerStatus = () => {
  const latestRun = Object.values(jobTelemetry.jobs)
    .map((j) => j.lastRunAt)
    .filter(Boolean)
    .sort()
    .pop() || null;

  return {
    status: jobTelemetry.startedAt ? 'active' : 'stopped',
    startedAt: jobTelemetry.startedAt,
    lastRun: latestRun,
    jobs: jobTelemetry.jobs,
  };
};

// Immediate manual trigger respecting concurrency locks
export const triggerJobsManually = async () => {
  console.log('Triggering background jobs manually...');
  await runWithTelemetry(
    'subscriptionExpiry',
    () => isSubscriptionExpiryRunning,
    (v) => { isSubscriptionExpiryRunning = v; },
    runSubscriptionExpiryJob
  );
  await runWithTelemetry(
    'failedSettlement',
    () => isFailedSettlementRunning,
    (v) => { isFailedSettlementRunning = v; },
    runFailedSettlementJob
  );
  await runWithTelemetry(
    'fifteenDaySettlement',
    () => isSevenDaySettlementRunning,
    (v) => { isSevenDaySettlementRunning = v; },
    runSevenDaySettlementJob
  );
};

export { runSubscriptionExpiryJob, runFailedSettlementJob, runSevenDaySettlementJob };
