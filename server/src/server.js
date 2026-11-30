import app from './app.js';
import { connectDB } from './config/db.js';
import { env } from './config/env.js';
import { startJobs } from './jobs/jobRunner.js';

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
    app.listen(PORT, '0.0.0.0', () => {
      console.log('==========================================');
      console.log(`🚀 FairKart API Server running on port ${PORT}`);
      console.log(`🌐 Environment: ${env.NODE_ENV}`);
      console.log('==========================================');
    });

    // Render keep-alive: ping health endpoint every 10 minutes to prevent cold sleep
    const renderUrl = process.env.RENDER_EXTERNAL_URL || 'https://baapoo-mart.onrender.com';
    if (renderUrl.includes('onrender.com')) {
      setInterval(() => {
        fetch(`${renderUrl}/api/health`).catch(() => {});
      }, 10 * 60 * 1000);
      console.log(`[KeepAlive] Scheduled self-ping for ${renderUrl} every 10m to prevent cold starts`);
    }

    startJobs();

  } catch (error) {
    console.error('[Fatal] MongoDB connection failed:', error.message);
    process.exit(1);
  }
};

startServer();