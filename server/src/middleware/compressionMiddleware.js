import zlib from 'zlib';

const COMPRESSIBLE_TYPES = /^(text\/|application\/(json|javascript|xml|x-javascript|xhtml\+xml)|image\/svg\+xml)/i;

/**
 * Lightweight zero-dependency gzip compression middleware for JSON, CSV, HTML, JS, and CSS responses.
 * Skips binary streams (PDF, images, archives), HEAD/204/304 responses, and small payloads (<1KB).
 */
export const compressionMiddleware = (req, res, next) => {
  if (req.method === 'HEAD') return next();
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) return next();

  const existingVary = res.getHeader('Vary');
  if (!existingVary) {
    res.setHeader('Vary', 'Accept-Encoding');
  } else if (!String(existingVary).toLowerCase().includes('accept-encoding')) {
    res.setHeader('Vary', `${existingVary}, Accept-Encoding`);
  }

  const originalJson = res.json.bind(res);
  const originalSend = res.send.bind(res);

  const shouldSkipCompression = (contentType, byteLength) => {
    if (res.headersSent) return true;
    if (res.statusCode === 204 || res.statusCode === 304) return true;
    if (res.getHeader('Content-Encoding')) return true;
    const cc = String(res.getHeader('Cache-Control') || '');
    if (cc.includes('no-transform')) return true;
    if (byteLength < 1024) return true;
    if (contentType && !COMPRESSIBLE_TYPES.test(String(contentType))) return true;
    return false;
  };

  res.json = function compressedJson(body) {
    if (body === undefined || body === null) {
      return originalJson(body);
    }
    const serialized = Buffer.from(JSON.stringify(body), 'utf8');
    if (shouldSkipCompression('application/json', serialized.length)) {
      return originalJson(body);
    }
    try {
      const gzipped = zlib.gzipSync(serialized, { level: zlib.constants.Z_BEST_SPEED });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.removeHeader('Content-Length');
      return res.end(gzipped);
    } catch {
      return originalJson(body);
    }
  };

  res.send = function compressedSend(body) {
    if (typeof body !== 'string' && !Buffer.isBuffer(body)) {
      return originalSend(body);
    }
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    const ct = res.getHeader('Content-Type') || (typeof body === 'string' ? 'text/plain; charset=utf-8' : '');
    if (shouldSkipCompression(ct, buf.length)) {
      return originalSend(body);
    }
    try {
      const gzipped = zlib.gzipSync(buf, { level: zlib.constants.Z_BEST_SPEED });
      if (!res.getHeader('Content-Type') && ct) {
        res.setHeader('Content-Type', ct);
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.removeHeader('Content-Length');
      return res.end(gzipped);
    } catch {
      return originalSend(body);
    }
  };

  next();
};
