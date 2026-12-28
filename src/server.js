require('dotenv').config();
const { loadConfig } = require('./config');
const { createApp } = require('./app');

async function main() {
  const config = loadConfig(process.env);
  const { app, startServices, stopServices } = await createApp(config);

  const server = app.listen(config.port, config.host, () => {
    console.log(
      `[SonosRemote] Listening on http://${config.host}:${config.port} (env=${config.nodeEnv}, mock=${config.mockSonos})`
    );
  });

  // Start Sonos discovery & cron scheduler in background so HTTP responds immediately
  startServices()
    .then(() => {
      console.log('[SonosRemote] Sonos discovery and schedule worker initialized.');
    })
    .catch((err) => {
      console.error('[SonosRemote] Initial Sonos discovery warning:', err.message);
    });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SonosRemote] Received ${signal}, shutting down cleanly...`);
    server.close(async () => {
      try {
        await stopServices();
      } catch (err) {
        console.error('[SonosRemote] Error during shutdown:', err.message);
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
