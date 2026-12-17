import express from 'express';
import {
  getActiveVendorPlans,
  getCurrentVendorSubscription,
  createVendorSubscriptionOrder,
  checkoutVendorSubscription,
  getVendorSubscriptionHistory
} from '../controllers/vendorSubscriptionPlanController.js';
import {
  getAvailablePlans as legacyGetAvailablePlans,
  getCurrentSubscription as legacyGetCurrentSubscription,
  createSubscriptionOrder,
  verifySubscriptionPayment,
  getSubscriptionHistory as legacyGetSubscriptionHistory
} from '../controllers/vendorSubscriptionController.js';
import { authenticate } from '../middleware/authMiddleware.js';
import { authorize } from '../middleware/roleMiddleware.js';
import { paymentLimiter } from '../middleware/rateLimiters.js';

const router = express.Router();

// Public: View active vendor subscription plans
router.get('/plans', getActiveVendorPlans);

// Protected: Vendor & Admin preview
router.use(authenticate);
router.use(authorize('VENDOR', 'ADMIN', 'SUPER_ADMIN'));

// Vendor current subscription
router.get('/', getCurrentVendorSubscription);
router.get('/current', getCurrentVendorSubscription);

// Purchase / Checkout
router.post('/create-order', paymentLimiter, createVendorSubscriptionOrder);
router.post('/checkout', paymentLimiter, checkoutVendorSubscription);
router.post('/subscribe', paymentLimiter, checkoutVendorSubscription);

// Audit history
router.get('/history', getVendorSubscriptionHistory);

// Legacy backwards-compatible endpoints
router.post('/order', paymentLimiter, createSubscriptionOrder);
router.post('/verify', paymentLimiter, verifySubscriptionPayment);
router.get('/legacy-plans', legacyGetAvailablePlans);

export default router;
