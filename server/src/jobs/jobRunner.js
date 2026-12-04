import { runSubscriptionExpiryJob } from './subscriptionExpiryJob.js';
import { runFailedSettlementJob } from './failedSettlementJob.js';
import { runSevenDaySettlementJob } from './sevenDaySettlementJob.js';

let isSubscriptionExpiryRunning = false;
let isFailedSettlementRunning = false;
let isSevenDaySettlementRunning = false;

export const startJobs = () => {
  console.log('Initializing scheduled background jobs...');

  // Run subscription expiry sync every 12 hours
  setInterval(async () => {
    if (isSubscriptionExpiryRunning) {
      console.log('Subscription expiry job is already running. Skipping.');
      return;
    }
    isSubscriptionExpiryRunning = true;
    try {
      await runSubscriptionExpiryJob();
    } finally {
      isSubscriptionExpiryRunning = false;
    }
  }, 12 * 60 * 60 * 1000);

  // Run failed settlement monitor every 12 hours
  setInterval(async () => {
    if (isFailedSettlementRunning) {
      console.log('Failed settlement job is already running. Skipping.');
      return;
    }
    isFailedSettlementRunning = true;
    try {
      await runFailedSettlementJob();
    } finally {
      isFailedSettlementRunning = false;
    }
  }, 12 * 60 * 60 * 1000);

  // Run 7-day vendor settlement split every 12 hours (plus once 60s after boot)
  const triggerSevenDaySplit = async () => {
    if (isSevenDaySettlementRunning) {
      console.log('7-Day settlement job is already running. Skipping.');
      return;
    }
    isSevenDaySettlementRunning = true;
    try {
      await runSevenDaySettlementJob();
    } finally {
      isSevenDaySettlementRunning = false;
    }
  };
  setTimeout(triggerSevenDaySplit, 60 * 1000);
  setInterval(triggerSevenDaySplit, 12 * 60 * 60 * 1000);
};

// Immediate manual trigger for integration tests
export const triggerJobsManually = async () => {
  console.log('Triggering background jobs manually...');
  await runSubscriptionExpiryJob();
  await runFailedSettlementJob();
  await runSevenDaySettlementJob();
};
export { runSubscriptionExpiryJob, runFailedSettlementJob, runSevenDaySettlementJob };
