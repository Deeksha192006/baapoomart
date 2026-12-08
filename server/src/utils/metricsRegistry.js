const startedAt = Date.now();

const metrics = {
  requestsTotal: 0,
  requestsByStatusClass: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
  errorsTotal: 0,
  totalDurationMs: 0,
  maxDurationMs: 0,
  slowRequestsTotal: 0,
};

export const recordHttpRequest = (statusCode, durationMs) => {
  metrics.requestsTotal += 1;
  metrics.totalDurationMs += durationMs;
  if (durationMs > metrics.maxDurationMs) {
    metrics.maxDurationMs = durationMs;
  }
  if (durationMs >= 1000) {
    metrics.slowRequestsTotal += 1;
  }

  if (statusCode >= 500) {
    metrics.requestsByStatusClass['5xx'] += 1;
    metrics.errorsTotal += 1;
  } else if (statusCode >= 400) {
    metrics.requestsByStatusClass['4xx'] += 1;
  } else if (statusCode >= 300) {
    metrics.requestsByStatusClass['3xx'] += 1;
  } else {
    metrics.requestsByStatusClass['2xx'] += 1;
  }
};

export const getRuntimeMetrics = () => {
  const mem = process.memoryUsage();
  const avgDurationMs = metrics.requestsTotal > 0
    ? Number((metrics.totalDurationMs / metrics.requestsTotal).toFixed(2))
    : 0;

  return {
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    processUptimeSeconds: Math.round(process.uptime()),
    http: {
      requestsTotal: metrics.requestsTotal,
      statusClasses: { ...metrics.requestsByStatusClass },
      errorsTotal: metrics.errorsTotal,
      avgDurationMs,
      maxDurationMs: metrics.maxDurationMs,
      slowRequestsTotal: metrics.slowRequestsTotal,
    },
    memoryMb: {
      rss: Math.round(mem.rss / (1024 * 1024)),
      heapTotal: Math.round(mem.heapTotal / (1024 * 1024)),
      heapUsed: Math.round(mem.heapUsed / (1024 * 1024)),
      external: Math.round(mem.external / (1024 * 1024)),
    },
  };
};
