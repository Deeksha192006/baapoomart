import express from 'express';
import {
  getHealthStatus,
  getLivenessStatus,
  getReadinessStatus,
  getSystemMetrics,
} from '../controllers/healthController.js';
import { authenticate, authorize } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/', getHealthStatus);
router.get('/liveness', getLivenessStatus);
router.get('/readiness', getReadinessStatus);
router.get('/metrics', authenticate, authorize('SUPER_ADMIN', 'ADMIN'), getSystemMetrics);

export default router;
