import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

import mongoSanitize from 'express-mongo-sanitize';

import routes from './routes/index.js';
import { errorHandler } from './middleware/errorMiddleware.js';
import { ApiError } from './utils/ApiError.js';
import { ERROR_CODES } from './constants/responseCodes.js';
import { env } from './config/env.js';

import { observabilityMiddleware } from './middleware/observabilityMiddleware.js';
import { compressionMiddleware } from './middleware/compressionMiddleware.js';
import { checkMaintenanceMode } from './middleware/superAdminMiddleware.js';
import { getRobotsTxt, getSitemapXml } from './controllers/seoController.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const possibleDistPaths = [
  path.resolve(__dirname, '../../client/dist'),
  path.resolve(__dirname, '../../../client/dist'),
  path.resolve(process.cwd(), '../client/dist'),
  path.resolve(process.cwd(), 'client/dist'),
];
const activeDistPath = possibleDistPaths.find((p) => fs.existsSync(p)) || null;

if (activeDistPath) {
  console.log(`[Frontend] Serving static frontend from: ${activeDistPath}`);
} else {
  console.warn('[Frontend Warning] No client/dist directory found to serve statically.');
}

const app = express();

app.set('trust proxy', 1);
app.use(observabilityMiddleware);
app.use(compressionMiddleware);

// Security Headers - permit Razorpay payment popups (Netbanking / UPI / 3DS)
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// Strict CORS configuration - allow configured client origins, Render host, and local dev
const allowedClientUrls = [
  ...(env.CLIENT_URL || '').split(','),
  ...(env.CORS_ORIGINS || '').split(','),
  env.RENDER_EXTERNAL_URL || '',
]
  .map((u) => u.trim().replace(/\/$/, ''))
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }
      const normalizedOrigin = origin.replace(/\/$/, '');
      if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin)) {
        return callback(null, true);
      }
      if (allowedClientUrls.includes(normalizedOrigin)) {
        return callback(null, true);
      }
      if (env.NODE_ENV !== 'production' && /^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(normalizedOrigin)) {
        return callback(null, true);
      }
      if (env.RENDER_EXTERNAL_URL && normalizedOrigin === env.RENDER_EXTERNAL_URL.replace(/\/$/, '')) {
        return callback(null, true);
      }
      return callback(new ApiError(403, `Origin ${origin} is not permitted by CORS policy`, ERROR_CODES.FORBIDDEN), false);
    },
    credentials: true,
  })
);

// Body Parsing & Cookie Parser (reduced from 50mb to 12mb to bound memory allocation)
app.use(express.json({
  limit: '12mb',
  verify: (req, res, buf) => {
    req.rawBody = buf.toString();
  }
}));
app.use(express.urlencoded({ extended: true, limit: '12mb' }));
app.use(cookieParser());
app.use(mongoSanitize());

// Request Logging
if (env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

// Global Rate Limiter (exempt signed/secret-verified external carrier & payment webhooks)
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) =>
    req.path === '/payments/webhook' ||
    req.path.startsWith('/shipping/webhook') ||
    req.path.startsWith('/shipping/delhivery/webhook') ||
    req.path.startsWith('/health'),
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again after 15 minutes',
    errorCode: ERROR_CODES.BAD_REQUEST,
  },
});
app.use('/api', limiter);

// Enforce Maintenance Mode (allow health & auth routes so admins can log in to disable maintenance)
app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/health') || req.path.startsWith('/auth')) {
    return next();
  }
  return checkMaintenanceMode(req, res, next);
});

// Search Engine Crawling Endpoints (must run before SPA static catch-all)
app.get('/robots.txt', getRobotsTxt);
app.get('/sitemap.xml', getSitemapXml);

// Base API Routes
app.use('/api', routes);

// Serve Static Frontend Assets in Production with immutable hash caching
if (activeDistPath) {
  app.use(
    express.static(activeDistPath, {
      maxAge: '7d',
      etag: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        } else if (/[.-][a-f0-9]{8,}\./i.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      return next();
    }
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(path.join(activeDistPath, 'index.html'));
  });
}

// 404 Handler for API
app.use((req, res, next) => {
  next(new ApiError(404, `Route ${req.originalUrl} not found`, ERROR_CODES.NOT_FOUND));
});

// Central Error Handler
app.use(errorHandler);

export default app;
