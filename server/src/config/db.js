import dns from 'dns';
import mongoose from 'mongoose';
import { env } from './env.js';

// Only apply custom DNS resolver for SRV connection strings when needed on constrained hosts
if (
  env.MONGO_URI.startsWith('mongodb+srv://') &&
  process.env.DISABLE_PUBLIC_DNS_FALLBACK !== 'true'
) {
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1']);
  } catch (err) {
    console.warn('[Database] Failed to set custom DNS servers:', err.message);
  }
}

const poolCounters = {
  totalCreated: 0,
  activeConnections: 0,
  checkedOutConnections: 0,
  peakCheckedOut: 0,
  listenersAttached: false,
};

function attachPoolListeners(client) {
  if (!client || poolCounters.listenersAttached) return;
  poolCounters.listenersAttached = true;
  client.on('connectionCreated', () => {
    poolCounters.totalCreated += 1;
    poolCounters.activeConnections += 1;
  });
  client.on('connectionClosed', () => {
    poolCounters.activeConnections = Math.max(0, poolCounters.activeConnections - 1);
  });
  client.on('connectionCheckedOut', () => {
    poolCounters.checkedOutConnections += 1;
    if (poolCounters.checkedOutConnections > poolCounters.peakCheckedOut) {
      poolCounters.peakCheckedOut = poolCounters.checkedOutConnections;
    }
  });
  client.on('connectionCheckOutFailed', () => {});
  client.on('connectionCheckedIn', () => {
    poolCounters.checkedOutConnections = Math.max(0, poolCounters.checkedOutConnections - 1);
  });
}

export const connectDB = async (maxRetries = 5) => {
  const options = {
    maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 100,
    minPoolSize: Number(process.env.MONGO_MIN_POOL_SIZE) || 10,
    maxIdleTimeMS: 30000,
    serverSelectionTimeoutMS: 8000,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 45000,
    heartbeatFrequencyMS: 10000,
    retryWrites: true,
    retryReads: true,
  };

  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      const conn = await mongoose.connect(env.MONGO_URI, options);
      attachPoolListeners(conn.connection?.getClient?.() || conn.connection?.client);
      console.log(`[Database] MongoDB Connected: ${conn.connection.host}`);

      // Detect topology support for multi-document ACID transactions
      const topologyType = conn.connection?.client?.topology?.description?.type;
      const isReplicaSet = Boolean(
        conn.connection?.client?.topology?.description?.setName ||
        ['ReplicaSetWithPrimary', 'Sharded'].includes(topologyType)
      );

      if (!isReplicaSet) {
        if (process.env.REQUIRE_REPLICA_SET === 'true') {
          throw new Error('Standalone MongoDB is disallowed when REQUIRE_REPLICA_SET=true (ACID transactions required).');
        }
        console.warn('[Database Warning] Standalone MongoDB detected — multi-document transaction methods stubbed for local compatibility.');
        const originalStartSession = mongoose.startSession.bind(mongoose);
        mongoose.startSession = async function (...args) {
          const session = await originalStartSession(...args);
          if (session) {
            session.startTransaction = function () {};
            session.commitTransaction = async function () {};
            session.abortTransaction = async function () {};
            session.inTransaction = function () { return false; };
            session.withTransaction = async function (fn) { return await fn(session); };
          }
          return session;
        };
      }

      return conn;
    } catch (error) {
      lastError = error;
      console.error(`[Database Error] Attempt ${attempt}/${maxRetries} failed: ${error.message}`);
      if (attempt < maxRetries) {
        const delayMs = attempt * 1500;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  throw lastError;
};

mongoose.connection.on('disconnected', () => {
  console.warn('[Database] Mongoose disconnected from MongoDB — automatic driver reconnect active');
});

mongoose.connection.on('reconnected', () => {
  console.log('[Database] Mongoose reconnected to MongoDB');
});

mongoose.connection.on('error', (err) => {
  console.error('[Database Error] Connection error:', err);
});

export function getDbPoolStats() {
  const conn = mongoose.connection;
  const readyStateMap = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  const topology = conn?.client?.topology;
  const servers = [];
  if (topology?.s?.servers) {
    for (const [address, srv] of topology.s.servers.entries()) {
      const pool = srv?.s?.pool;
      servers.push({
        address,
        totalConnections: pool?.totalConnectionCount ?? null,
        availableConnections: pool?.availableConnectionCount ?? null,
        waitQueueSize: pool?.waitQueueSize ?? null,
      });
    }
  }
  return {
    state: readyStateMap[conn.readyState] || 'unknown',
    readyState: conn.readyState,
    host: conn.host || null,
    name: conn.name || null,
    configuredMaxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 100,
    configuredMinPoolSize: Number(process.env.MONGO_MIN_POOL_SIZE) || 10,
    activeConnections: poolCounters.activeConnections,
    checkedOutConnections: poolCounters.checkedOutConnections,
    peakCheckedOutConnections: poolCounters.peakCheckedOut,
    totalConnectionsCreated: poolCounters.totalCreated,
    servers,
  };
}
