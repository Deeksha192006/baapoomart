/**
 * Short-lived HTTP cache headers for strictly public, read-only catalog/reference GET endpoints.
 * Never use on user-specific, cart, checkout, inventory-mutation, commission, or admin data.
 */
export const cachePublic = (maxAgeSeconds = 60, staleWhileRevalidateSeconds = 120) => {
  return (req, res, next) => {
    if (req.method === 'GET' && !req.headers.authorization && !req.cookies?.accessToken) {
      res.setHeader(
        'Cache-Control',
        `public, max-age=${maxAgeSeconds}, stale-while-revalidate=${staleWhileRevalidateSeconds}`
      );
    } else {
      res.setHeader('Cache-Control', 'private, no-store');
    }
    next();
  };
};

export const noStore = (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  next();
};
