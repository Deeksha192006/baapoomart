import compression from 'compression';

/**
 * Asynchronous streaming HTTP compression middleware powered by `compression`.
 * Avoids blocking the Node.js event loop under concurrent traffic.
 */
export const compressionMiddleware = compression({
  threshold: 1024,
  level: 4,
  filter: (req, res) => {
    if (req.headers['x-no-compression']) {
      return false;
    }
    return compression.filter(req, res);
  },
});
