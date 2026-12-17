import { ApiError } from '../utils/ApiError.js';
import { ERROR_CODES } from '../constants/responseCodes.js';

export const authorize = (...allowedRoles) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return next(new ApiError(401, 'User not authenticated', ERROR_CODES.UNAUTHORIZED));
      }

      const currentRole = (req.user.role || '').toUpperCase();
      const normalizedAllowed = allowedRoles.map((r) => String(r).toUpperCase());

      // Only SUPER_ADMIN has unconditional master bypass; ADMIN must be explicitly allowed on a route
      if (currentRole === 'SUPER_ADMIN') {
        return next();
      }

      if (normalizedAllowed.includes(currentRole)) {
        return next();
      }

      // If route allows VENDOR, check if the authenticated user has an active/approved vendor profile
      if (normalizedAllowed.includes('VENDOR')) {
        const { Vendor } = await import('../models/Vendor.js');
        const vendor = await Vendor.findOne({ userId: req.user._id });
        if (vendor && (vendor.status === 'APPROVED' || vendor.status === 'ACTIVE')) {
          req.user.role = 'VENDOR';
          req.vendor = vendor;
          return next();
        }
      }

      return next(
        new ApiError(
          403,
          `Access denied. Required role: [${allowedRoles.join(', ')}]`,
          ERROR_CODES.FORBIDDEN
        )
      );
    } catch (err) {
      return next(err);
    }
  };
};
