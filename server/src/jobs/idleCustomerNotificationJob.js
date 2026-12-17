import { idleCustomerService } from '../services/idleCustomerService.js';

export const runIdleCustomerNotificationJob = async () => {
  try {
    const result = await idleCustomerService.notifySuperAdminsIdleCustomers({ days: 30 });
    if (result.notified) {
      console.log(
        `[IdleCustomerJob] Notified ${result.adminsCount} Super Admin(s) about ${result.idleCount} idle customer(s) (30+ days without order).`
      );
    } else {
      console.log(`[IdleCustomerJob] Checked idle customers: ${result.idleCount} found.`);
    }
    return result;
  } catch (err) {
    console.error('[IdleCustomerJob] Failed to check/notify idle customers:', err.message);
    throw err;
  }
};
