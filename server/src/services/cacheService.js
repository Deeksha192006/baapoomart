import Redis from 'ioredis';

const MAX_MEMORY_CACHE_ENTRIES = 1500;
const memoryCache = new Map();
const inFlightRequests = new Map();

const stats = {
  hits: 0,
  misses: 0,
  sets: 0,
  invalidations: 0,
  redisConnected: false,
};

let redisClient = null;
let redisAttempted = false;

function initRedisIfConfigured() {
  if (redisAttempted) return;
  redisAttempted = true;

  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || process.env.DISABLE_REDIS === 'true') {
    return;
  }

  try {
    const client = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 1500,
      retryStrategy: (times) => {
        // Retry slowly only if Redis was previously used; otherwise stay silent on local/VPS without Redis
        if (times > 2) return null;
        return 2000;
      },
    });

    client.on('ready', () => {
      stats.redisConnected = true;
      console.log('[CacheService] Connected to Redis cache backend.');
    });

    client.on('end', () => {
      stats.redisConnected = false;
    });

    client.on('error', () => {
      stats.redisConnected = false;
    });

    redisClient = client;
    client.connect().catch(() => {
      stats.redisConnected = false;
    });
  } catch {
    stats.redisConnected = false;
  }
}

initRedisIfConfigured();

function pruneExpiredMemory() {
  const now = Date.now();
  for (const [key, entry] of memoryCache.entries()) {
    if (entry.expiresAt <= now) {
      memoryCache.delete(key);
    }
  }
  while (memoryCache.size > MAX_MEMORY_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    memoryCache.delete(oldestKey);
  }
}

export const cacheService = {
  async get(key) {
    if (stats.redisConnected && redisClient) {
      try {
        const raw = await redisClient.get(key);
        if (raw !== null) {
          stats.hits += 1;
          return JSON.parse(raw);
        }
      } catch {
        // Fall through to in-memory cache
      }
    }

    const entry = memoryCache.get(key);
    if (entry) {
      if (entry.expiresAt > Date.now()) {
        stats.hits += 1;
        return entry.value;
      }
      memoryCache.delete(key);
    }

    stats.misses += 1;
    return null;
  },

  async set(key, value, ttlSeconds = 60) {
    const ttl = Math.max(1, Number(ttlSeconds) || 60);
    stats.sets += 1;

    if (stats.redisConnected && redisClient) {
      try {
        await redisClient.set(key, JSON.stringify(value), 'EX', ttl);
      } catch {
        // Fall through to memory store
      }
    }

    memoryCache.set(key, {
      value,
      expiresAt: Date.now() + ttl * 1000,
    });
    if (memoryCache.size > MAX_MEMORY_CACHE_ENTRIES) {
      pruneExpiredMemory();
    }
  },

  async del(key) {
    stats.invalidations += 1;
    memoryCache.delete(key);
    if (stats.redisConnected && redisClient) {
      try {
        await redisClient.del(key);
      } catch {
        // Ignore Redis error
      }
    }
  },

  async invalidatePrefix(prefix) {
    stats.invalidations += 1;
    for (const key of memoryCache.keys()) {
      if (key.startsWith(prefix)) {
        memoryCache.delete(key);
      }
    }
    if (stats.redisConnected && redisClient) {
      try {
        const keys = await redisClient.keys(`${prefix}*`);
        if (keys.length > 0) {
          await redisClient.del(keys);
        }
      } catch {
        // Ignore Redis error
      }
    }
  },

  /**
   * Single-flight get-or-compute helper prevents cache stampede / thundering herd
   * when many concurrent users request the same cold key at once.
   */
  async getOrSet(key, ttlSeconds, fetcher) {
    const cached = await this.get(key);
    if (cached !== null && cached !== undefined) {
      return cached;
    }

    if (inFlightRequests.has(key)) {
      return inFlightRequests.get(key);
    }

    const promise = (async () => {
      try {
        const freshValue = await fetcher();
        if (freshValue !== undefined && freshValue !== null) {
          await this.set(key, freshValue, ttlSeconds);
        }
        return freshValue;
      } finally {
        inFlightRequests.delete(key);
      }
    })();

    inFlightRequests.set(key, promise);
    return promise;
  },

  getStats() {
    return {
      backend: stats.redisConnected ? 'redis+memory' : 'memory',
      redisConnected: stats.redisConnected,
      hits: stats.hits,
      misses: stats.misses,
      sets: stats.sets,
      invalidations: stats.invalidations,
      memoryEntries: memoryCache.size,
      hitRatePercent:
        stats.hits + stats.misses > 0
          ? Number(((stats.hits / (stats.hits + stats.misses)) * 100).toFixed(2))
          : 0,
    };
  },

  async shutdown() {
    if (redisClient) {
      try {
        await redisClient.quit();
      } catch {
        redisClient.disconnect();
      }
      stats.redisConnected = false;
    }
  },
};

export default cacheService;
