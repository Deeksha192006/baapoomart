import crypto from 'crypto';
import { recordHttpRequest } from '../utils/metricsRegistry.js';

const SENSITIVE_QUERY_KEYS = ['password', 'token', 'secret', 'key', 'authorization', 'signature', 'otp', 'mfa'];

function sanitizeUrlForLog(rawUrl = '') {
  const [pathname, query] = String(rawUrl).split('?');
  if (!query) return pathname;
  const lower = query.toLowerCase();
  if (SENSITIVE_QUERY_KEYS.some((k) => lower.includes(k))) {
    return `${pathname}?[REDACTED]`;
  }
  return rawUrl;
}

export const observabilityMiddleware = (req, res, next) => {
  req.requestId = req.headers['x-request-id'] || crypto.randomUUID();
  res.setHeader('x-request-id', req.requestId);

  const start = Date.now();

  res.on('finish', () => {
    const durationMs = Date.now() - start;
    const { method, originalUrl } = req;
    const { statusCode } = res;

    recordHttpRequest(statusCode, durationMs);

    const safePath = sanitizeUrlForLog(originalUrl);
    const level = statusCode >= 500 ? 'ERROR' : statusCode >= 400 ? 'WARN' : 'INFO';

    if (process.env.LOG_FORMAT === 'json' || process.env.NODE_ENV === 'production') {
      const logLine = JSON.stringify({
        ts: new Date().toISOString(),
        level,
        requestId: req.requestId,
        method,
        path: safePath,
        statusCode,
        durationMs,
        ip: req.ip,
      });
      if (statusCode >= 500) {
        console.error(logLine);
      } else {
        console.log(logLine);
      }
    } else if (statusCode >= 400 || durationMs >= 1000 || process.env.LOG_ALL_REQUESTS === 'true') {
      console.log(
        `[${new Date().toISOString()}] [${level}] [reqId:${req.requestId}] ${method} ${safePath} Status:${statusCode} - ${durationMs}ms`
      );
    }
  });

  next();
};
