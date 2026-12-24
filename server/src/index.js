import { config } from './config.js';
import { connectDB, disconnectDB } from './db.js';
import { createApp } from './app.js';

const start = async () => {
  await connectDB(config.mongoUri);
  console.log(`[server] MongoDB connected (${config.env})`);

  if (process.env.SEED_ON_START === 'true') {
    const { seedDemoData } = await import('./seed.js');
    await seedDemoData({ log: false });
    console.log('[server] Demo users and scenarios are up to date');
  }

  const app = createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log(`[server] API listening on http://${config.host}:${config.port}`);
  });

  const shutdown = async (signal) => {
    console.log(`[server] ${signal} received, shutting down`);
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
};

start().catch((error) => {
  console.error('[server] Failed to start:', error.message);
  process.exit(1);
});
