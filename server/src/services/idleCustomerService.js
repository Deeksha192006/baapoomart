import { User } from '../models/User.js';
import { Order } from '../models/Order.js';
import { ROLES, USER_STATUS } from '../constants/roles.js';
import { notificationService } from './notificationService.js';

const DEFAULT_IDLE_DAYS = 30;

function getCutoffDate(days = DEFAULT_IDLE_DAYS) {
  const parsedDays = Math.max(1, parseInt(days, 10) || DEFAULT_IDLE_DAYS);
  const cutoffDate = new Date(Date.now() - parsedDays * 24 * 60 * 60 * 1000);
  return { parsedDays, cutoffDate };
}

function getLatestActivityDate(user) {
  return user.lastLoginAt || user.createdAt;
}

export const idleCustomerService = {
  /**
   * Find customers who logged in (or joined) >= `days` ago and have not placed
   * any non-cancelled order within the last `days` days.
   */
  async getIdleCustomers({ days = DEFAULT_IDLE_DAYS, search = '', page = 1, limit = 50 } = {}) {
    const { parsedDays, cutoffDate } = getCutoffDate(days);

    const userFilter = {
      role: ROLES.CUSTOMER,
      status: { $nin: [USER_STATUS.DELETED, USER_STATUS.SUSPENDED, USER_STATUS.BLOCKED] },
      $or: [
        { lastLoginAt: { $lte: cutoffDate } },
        { createdAt: { $lte: cutoffDate } },
      ],
    };

    if (search && String(search).trim()) {
      const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      userFilter.$and = [
        {
          $or: [
            { name: regex },
            { email: regex },
            { phone: regex },
          ],
        },
      ];
    }

    const candidateUsers = await User.find(userFilter)
      .select('name email phone status lastLoginAt createdAt')
      .sort({ lastLoginAt: 1, createdAt: 1 })
      .lean();

    if (candidateUsers.length === 0) {
      return {
        count: 0,
        thresholdDays: parsedDays,
        cutoffDate,
        customers: [],
        pagination: { page: 1, limit: Number(limit) || 50, total: 0, pages: 1 },
      };
    }

    const candidateIds = candidateUsers.map((u) => u._id);
    const orderStats = await Order.aggregate([
      {
        $match: {
          userId: { $in: candidateIds },
          orderStatus: { $ne: 'CANCELLED' },
        },
      },
      {
        $group: {
          _id: '$userId',
          lastOrderAt: { $max: '$createdAt' },
          totalOrders: { $sum: 1 },
          totalSpent: { $sum: { $ifNull: ['$grandTotal', '$total'] } },
        },
      },
    ]);

    const orderMap = new Map(orderStats.map((item) => [String(item._id), item]));
    const nowMs = Date.now();

    const allIdleCustomers = [];
    for (const user of candidateUsers) {
      const ord = orderMap.get(String(user._id));
      const hasRecentOrder = ord?.lastOrderAt && new Date(ord.lastOrderAt) >= cutoffDate;
      if (hasRecentOrder) continue;

      const loginRefDate = getLatestActivityDate(user);
      const daysSinceLastLogin = Math.max(
        0,
        Math.floor((nowMs - new Date(loginRefDate).getTime()) / (24 * 60 * 60 * 1000))
      );
      const idleBaseDate = ord?.lastOrderAt || loginRefDate;
      const daysWithoutOrder = Math.max(
        parsedDays,
        Math.floor((nowMs - new Date(idleBaseDate).getTime()) / (24 * 60 * 60 * 1000))
      );

      allIdleCustomers.push({
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        status: user.status,
        lastLoginAt: user.lastLoginAt || null,
        createdAt: user.createdAt,
        lastOrderAt: ord?.lastOrderAt || null,
        totalOrders: ord?.totalOrders || 0,
        totalSpent: Math.round((ord?.totalSpent || 0) * 100) / 100,
        daysSinceLastLogin,
        daysWithoutOrder,
        idleReason: ord?.lastOrderAt
          ? `No order in ${daysWithoutOrder} days`
          : `Logged in ${daysSinceLastLogin} days ago — Never ordered`,
      });
    }

    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const parsedLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
    const total = allIdleCustomers.length;
    const pages = Math.max(1, Math.ceil(total / parsedLimit));
    const startIdx = (parsedPage - 1) * parsedLimit;
    const customers = allIdleCustomers.slice(startIdx, startIdx + parsedLimit);

    return {
      count: total,
      thresholdDays: parsedDays,
      cutoffDate,
      customers,
      pagination: {
        page: parsedPage,
        limit: parsedLimit,
        total,
        pages,
      },
    };
  },

  async getIdleCustomerCount({ days = DEFAULT_IDLE_DAYS } = {}) {
    const { cutoffDate } = getCutoffDate(days);

    const candidateUsers = await User.find({
      role: ROLES.CUSTOMER,
      status: { $nin: [USER_STATUS.DELETED, USER_STATUS.SUSPENDED, USER_STATUS.BLOCKED] },
      $or: [
        { lastLoginAt: { $lte: cutoffDate } },
        { createdAt: { $lte: cutoffDate } },
      ],
    })
      .select('_id')
      .lean();

    if (candidateUsers.length === 0) return 0;

    const candidateIds = candidateUsers.map((u) => u._id);
    const recentBuyerIds = await Order.distinct('userId', {
      userId: { $in: candidateIds },
      orderStatus: { $ne: 'CANCELLED' },
      createdAt: { $gte: cutoffDate },
    });

    const recentSet = new Set(recentBuyerIds.map((id) => String(id)));
    return candidateIds.filter((id) => !recentSet.has(String(id))).length;
  },

  /**
   * Create a daily deduplicated high-priority notification for all Super Admins
   * when idle customers (30+ days without ordering) exist.
   */
  async notifySuperAdminsIdleCustomers({ days = DEFAULT_IDLE_DAYS, force = false } = {}) {
    const { parsedDays } = getCutoffDate(days);
    const idleCount = await this.getIdleCustomerCount({ days: parsedDays });
    if (idleCount <= 0) {
      return { notified: false, idleCount: 0, adminsCount: 0 };
    }

    const superAdmins = await User.find({
      role: ROLES.SUPER_ADMIN,
      status: USER_STATUS.ACTIVE,
    })
      .select('_id')
      .lean();

    if (superAdmins.length === 0) {
      return { notified: false, idleCount, adminsCount: 0 };
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const notifications = superAdmins.map((admin) => ({
      userId: admin._id,
      title: `${idleCount} Idle Customer${idleCount === 1 ? '' : 's'} (No Order in ${parsedDays}+ Days)`,
      message: `${idleCount} registered customer${idleCount === 1 ? ' has' : 's have'} not placed any product order for ${parsedDays}+ days after logging into BAAPOO MART.`,
      type: 'ALERT',
      priority: 'HIGH',
      link: '/super-admin/sales-report?openIdle=1',
      data: {
        idleCustomersCount: idleCount,
        thresholdDays: parsedDays,
        generatedAt: new Date().toISOString(),
      },
      ...(force ? {} : { dedupeKey: `IDLE_CUSTOMERS_${parsedDays}D_${dateStamp}_${admin._id}` }),
    }));

    await notificationService.createBulkNotifications(notifications);
    return { notified: true, idleCount, adminsCount: superAdmins.length };
  },

  /**
   * Send an in-app engagement notification directly to selected or all idle customers.
   */
  async notifyIdleCustomers({ customerIds = [], days = DEFAULT_IDLE_DAYS, title = '', message = '' } = {}) {
    const { parsedDays } = getCutoffDate(days);
    let targetIds = Array.isArray(customerIds) ? customerIds.filter(Boolean) : [];

    if (targetIds.length === 0) {
      const idleRes = await this.getIdleCustomers({ days: parsedDays, page: 1, limit: 200 });
      targetIds = idleRes.customers.map((c) => c._id);
    }

    if (targetIds.length === 0) {
      return { sentCount: 0 };
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const finalTitle = title?.trim() || 'We miss you at BAAPOO MART!';
    const finalMessage =
      message?.trim() ||
      'Explore our latest products, deals, and Fast Delivery across BAAPOO MART. Place your order today!';

    const notifications = targetIds.map((uid) => ({
      userId: uid,
      title: finalTitle,
      message: finalMessage,
      type: 'PROMO',
      priority: 'NORMAL',
      link: '/products',
      dedupeKey: `IDLE_REMINDER_${dateStamp}_${uid}`,
    }));

    const created = await notificationService.createBulkNotifications(notifications);
    return { sentCount: created.length, targetedCount: targetIds.length };
  },
};

export default idleCustomerService;
