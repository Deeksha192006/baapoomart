import dns from 'dns';
import mongoose from 'mongoose';
import app from './app.js';
import { connectDB } from './config/db.js';
import { env } from './config/env.js';
import { startJobs, stopJobs } from './jobs/jobRunner.js';
import { taskQueue } from './jobs/taskQueue.js';
import { cacheService } from './services/cacheService.js';
import { attachSocketServer, closeSocketServer } from './realtime/socketServer.js';

// Force IPv4 DNS resolution first so Razorpay Live IPv4 whitelists work reliably on dual-stack hosts
dns.setDefaultResultOrder('ipv4first');

let httpServer = null;
let keepAliveInterval = null;
let isShuttingDown = false;

const shutdown = async (signal, exitCode = 0) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  app.set('isShuttingDown', true);
  console.log(`[Lifecycle] Received ${signal}. Initiating graceful shutdown...`);

  if (keepAliveInterval) {
    clearInterval(keepAliveInterval);
    keepAliveInterval = null;
  }
  stopJobs();

  const forceExitTimer = setTimeout(() => {
    console.error('[Lifecycle] Forced exit after graceful shutdown timeout.');
    process.exit(exitCode || 1);
  }, 12000);
  forceExitTimer.unref();

  try {
    if (httpServer) {
      if (typeof httpServer.closeIdleConnections === 'function') {
        httpServer.closeIdleConnections();
      }
      await closeSocketServer();
      await new Promise((resolve) => httpServer.close(resolve));
      console.log('[Lifecycle] HTTP server closed.');
    }
    await taskQueue.drain(4000);
    await cacheService.shutdown();
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close(false);
      console.log('[Lifecycle] MongoDB connection closed.');
    }
    clearTimeout(forceExitTimer);
    process.exit(exitCode);
  } catch (err) {
    console.error('[Lifecycle] Error during graceful shutdown:', err);
    process.exit(1);
  }
};

process.on('SIGTERM', () => shutdown('SIGTERM', 0));
process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('unhandledRejection', (reason) => {
  console.error('[Process Error] Unhandled Promise Rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[Process Fatal] Uncaught Exception:', err);
  shutdown('UNCAUGHT_EXCEPTION', 1);
});

const startServer = async () => {
  try {
    // Connect to MongoDB FIRST
    await connectDB();

    console.log('[Database] Connection established successfully.');

    // Auto-seed territories if incomplete
    try {
      const { Territory } = await import('./models/Territory.js');
      const count = await Territory.countDocuments({ type: 'DISTRICT', state: 'Tamil Nadu' });
      if (count < 30) {
        console.log('[Territories] Incomplete territory database detected. Seeding Indian states & dispatch hubs...');
        const { seedTerritories } = await import('../scripts/seedTerritories.js');
        await seedTerritories();
      }
    } catch (terrErr) {
      console.warn('[Territories] Auto-seed check notice:', terrErr.message);
    }

    // Auto-seed legal documents if empty
    try {
      const { legalDocumentService } = await import('./services/legalDocumentService.js');
      await legalDocumentService.ensureDefaultDocuments();
    } catch (legalErr) {
      console.warn('[LegalDocuments] Auto-seed check notice:', legalErr.message);
    }

    const PORT = env.PORT || 5000;

    // Start API only after MongoDB is connected
    httpServer = app.listen(PORT, '0.0.0.0', () => {
      console.log('==========================================');
      console.log(`🚀 BAAPOO MART API Server running on port ${PORT}`);
      console.log(`🌐 Environment: ${env.NODE_ENV}`);
      console.log('==========================================');
    });

    // Keep-alive & request timeouts aligned above standard reverse-proxy 60s timeout
    httpServer.keepAliveTimeout = 65000;
    httpServer.headersTimeout = 66000;
    httpServer.requestTimeout = 35000;

    // Attach authenticated Socket.IO real-time updates
    attachSocketServer(httpServer);

    // Render keep-alive: only run when RENDER_EXTERNAL_URL is explicitly configured
    const renderUrl = env.RENDER_EXTERNAL_URL;
    if (renderUrl && renderUrl.includes('onrender.com')) {
      keepAliveInterval = setInterval(() => {
        fetch(`${renderUrl.replace(/\/$/, '')}/api/health`).catch(() => {});
      }, 10 * 60 * 1000);
      keepAliveInterval.unref();
      console.log(`[KeepAlive] Scheduled self-ping for ${renderUrl} every 10m to prevent cold starts`);
    }

    startJobs();
  } catch (error) {
    console.error('[Fatal] MongoDB connection failed:', error.message);
    process.exit(1);
  }
};

startServer();
