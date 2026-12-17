import jwt from 'jsonwebtoken';
import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';
import { ROLES } from '../constants/roles.js';
import { Settings } from '../models/Settings.js';
import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { cacheService } from '../services/cacheService.js';
import { authenticate } from './authMiddleware.js';

/**
 * Strict Super Admin Authorization Middleware.
 * Rejects any user who is not authenticated or does not hold the SUPER_ADMIN role.
 */
export const requireSuperAdmin = (req, res, next) => {
  if (!req.user) {
    throw new ApiError(401, 'Authentication required', ERROR_CODES.UNAUTHORIZED);
  }

  if (req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Access denied: Super Admin privilege required', ERROR_CODES.FORBIDDEN);
  }

  next();
};

/**
 * Middleware to check if maintenance mode is active.
 * Super Admins are always allowed through to manage the platform.
 */
export const checkMaintenanceMode = async (req, res, next) => {
  try {
    const maintenanceValue = await cacheService.getOrSet(
      'setting:MAINTENANCE_MODE',
      15,
      async () => {
        const setting = await Settings.findOne({ key: 'MAINTENANCE_MODE' }).select('value').lean();
        return setting?.value === true || setting?.value === 'true';
      }
    );

    if (maintenanceValue) {
      // Allow auth endpoints and super admin routes through token check
      if (req.user && req.user.role === ROLES.SUPER_ADMIN) {
        return next();
      }

      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
          const token = authHeader.split(' ')[1];
          const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET);
          if (decoded?.role === ROLES.SUPER_ADMIN) {
            const user = await User.findById(decoded.userId).select('role status tokenVersion').lean();
            if (
              user &&
              user.role === ROLES.SUPER_ADMIN &&
              user.status === 'ACTIVE' &&
              (decoded.tv === undefined || Number(decoded.tv) === Number(user.tokenVersion || 0))
            ) {
              return next();
            }
          }
        } catch {
          // Ignore invalid/expired token and fall through to 503 maintenance response
        }
      }

      return res.status(503).json({
        success: false,
        message: 'The platform is currently undergoing scheduled maintenance. Please check back shortly.',
        errorCode: 'MAINTENANCE_MODE_ACTIVE',
        isMaintenance: true,
      });
    }

    next();
  } catch {
    // If setting check fails, fail open to avoid downtime
    next();
  }
};

export const authenticateUser = authenticate;
export const authorizeRoles = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      throw new ApiError(403, 'Access denied: Insufficient permissions', ERROR_CODES.FORBIDDEN);
    }
    next();
  };
};
