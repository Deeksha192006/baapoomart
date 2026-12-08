import express from 'express';
import {
  getProducts,
  getProductBySlug,
  getFeaturedProducts,
  getNewArrivals,
  getBestSelling,
  getTopRated,
  getHomeShowcase,
} from '../controllers/productController.js';

import { authenticate } from '../middleware/authMiddleware.js';
import { authorize } from '../middleware/roleMiddleware.js';
import { cachePublic } from '../middleware/cacheMiddleware.js';
import { createVendorProduct } from '../controllers/vendorController.js';

const router = express.Router();

router.get('/home-showcase', cachePublic(60, 120), getHomeShowcase);
router.get('/', cachePublic(30, 60), getProducts);
router.post('/', authenticate, authorize('VENDOR', 'ADMIN', 'SUPER_ADMIN'), createVendorProduct);
router.get('/featured', cachePublic(60, 120), getFeaturedProducts);
router.get('/new-arrivals', cachePublic(60, 120), getNewArrivals);
router.get('/best-selling', cachePublic(60, 120), getBestSelling);
router.get('/top-rated', cachePublic(60, 120), getTopRated);
router.get('/:slug', cachePublic(30, 60), getProductBySlug);

export default router;
