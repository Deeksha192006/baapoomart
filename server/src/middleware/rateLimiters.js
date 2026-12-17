import rateLimit from 'express-rate-limit';
import { ERROR_CODES } from '../constants/responseCodes.js';

const userOrIpKey = (req) => (req.user?._id ? `u:${req.user._id.toString()}` : `ip:${req.ip}`);

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const account = String(
      req.body?.email || req.body?.phone || req.body?.identifier || ''
    )
      .trim()
      .toLowerCase();
    return account ? `${req.ip}:${account}` : `ip:${req.ip}`;
  },
  message: {
    success: false,
    message: 'Too many authentication attempts, please try again after 15 minutes',
    errorCode: ERROR_CODES.BAD_REQUEST,
  },
});

export const refreshLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: userOrIpKey,
  message: {
    success: false,
    message: 'Too many session refresh requests, please slow down',
    errorCode: ERROR_CODES.BAD_REQUEST,
  },
});

export const mutationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: userOrIpKey,
  message: {
    success: false,
    message: 'Too many state mutation requests, please slow down briefly',
    errorCode: ERROR_CODES.BAD_REQUEST,
  },
});

export const paymentLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: userOrIpKey,
  message: {
    success: false,
    message: 'Too many payment/order attempts, please try again shortly',
    errorCode: ERROR_CODES.BAD_REQUEST,
  },
});
