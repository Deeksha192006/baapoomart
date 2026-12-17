import os from 'os';
import mongoose from 'mongoose';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncWrapper } from '../utils/asyncWrapper.js';
import { getJobRunnerStatus } from '../jobs/jobRunner.js';
import { getRuntimeMetrics } from '../utils/metricsRegistry.js';
import { getDbPoolStats } from '../config/db.js';
import { cacheService } from '../services/cacheService.js';
import { taskQueue } from '../jobs/taskQueue.js';
import { getSocketStats } from '../realtime/socketServer.js';

export const getHealthStatus = asyncWrapper(async (req, res) => {
  const isShuttingDown = Boolean(req.app.get('isShuttingDown'));
  const dbState = mongoose.connection.readyState;
  const dbStates = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };

  let dbLatency = null;
  let dbHealthy = false;
  if (dbState === 1) {
    const start = Date.now();
    try {
      await mongoose.connection.db.admin().ping();
      dbLatency = Date.now() - start;
      dbHealthy = true;
    } catch {
      dbLatency = 'error';
      dbHealthy = false;
    }
  }

  const runtime = getRuntimeMetrics();
  const cpuUsage = process.cpuUsage();
  const healthy = dbHealthy && !isShuttingDown;
  const statusCode = healthy ? 200 : 503;

  const healthData = {
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    status: isShuttingDown ? 'SHUTTING_DOWN' : healthy ? 'UP' : 'DEGRADED',
    database: {
      status: dbStates[dbState] || 'unknown',
      latencyMs: dbLatency,
      pool: getDbPoolStats(),
    },
    cache: cacheService.getStats(),
    taskQueue: taskQueue.getStats(),
    realtime: getSocketStats(),
    jobRunner: getJobRunnerStatus(),
    memoryMb: runtime.memoryMb,
    cpu: {
      userMs: Math.round(cpuUsage.user / 1000),
      systemMs: Math.round(cpuUsage.system / 1000),
      loadAvg: os.loadavg(),
      cpus: os.cpus().length,
    },
    http: runtime.http,
  };

  return res.status(statusCode).json(
    new ApiResponse(
      statusCode,
      healthData,
      healthy ? 'BAAPOO MART API Service is healthy' : 'BAAPOO MART API Service is degraded'
    )
  );
});

export const getLivenessStatus = asyncWrapper(async (req, res) => {
  return res.status(200).json(new ApiResponse(200, {
    status: 'UP',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  }, 'Liveness check passed'));
});

export const getReadinessStatus = asyncWrapper(async (req, res) => {
  if (req.app.get('isShuttingDown')) {
    return res.status(503).json(
      new ApiResponse(503, { status: 'SHUTTING_DOWN' }, 'Service is shutting down')
    );
  }
  const dbState = mongoose.connection.readyState;
  const isDbConnected = dbState === 1;

  let dbLatency = null;
  if (isDbConnected) {
    const start = Date.now();
    try {
      await mongoose.connection.db.admin().ping();
      dbLatency = Date.now() - start;
    } catch {
      return res.status(503).json(new ApiResponse(503, {
        status: 'NOT_READY',
        database: { status: 'error' },
      }, 'Database readiness check failed'));
    }
  }

  const status = isDbConnected ? 'READY' : 'NOT_READY';
  const statusCode = isDbConnected ? 200 : 503;

  return res.status(statusCode).json(new ApiResponse(statusCode, {
    status,
    database: {
      status: isDbConnected ? 'connected' : 'disconnected',
      latencyMs: dbLatency,
      pool: getDbPoolStats(),
    },
  }, isDbConnected ? 'Service is ready' : 'Service is not ready'));
});

export const getSystemMetrics = asyncWrapper(async (req, res) => {
  const dbState = mongoose.connection.readyState;
  const cpuUsage = process.cpuUsage();
  return res.status(200).json(
    new ApiResponse(200, {
      timestamp: new Date().toISOString(),
      databaseConnected: dbState === 1,
      databasePool: getDbPoolStats(),
      cache: cacheService.getStats(),
      taskQueue: taskQueue.getStats(),
      realtime: getSocketStats(),
      jobRunner: getJobRunnerStatus(),
      cpu: {
        userMs: Math.round(cpuUsage.user / 1000),
        systemMs: Math.round(cpuUsage.system / 1000),
        loadAvg: os.loadavg(),
      },
      ...getRuntimeMetrics(),
    }, 'System runtime metrics fetched')
  );
});
