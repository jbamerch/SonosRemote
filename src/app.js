const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');

const { AppDatabase } = require('./db');
const { bootstrapAdmin, createAuthMiddleware } = require('./auth');
const { SonosController } = require('./sonos/manager');
const { SseHub } = require('./sse');
const { ScheduleWorker } = require('./scheduler');
const { createArtProxyHandler } = require('./artProxy');
const { MediaStreamProxy } = require('./media/streamProxy');

const { createAuthRouter } = require('./routes/auth');
const { createZonesRouter } = require('./routes/zones');
const { createSchedulesRouter } = require('./routes/schedules');
const { createScenesRouter } = require('./routes/scenes');
const { createAdminRouter } = require('./routes/admin');
const { createMediaRouter } = require('./routes/media');

async function createApp(config) {
  const db = new AppDatabase(config.dbPath, {
    timezone: config.timezone,
    manualSpeakerIps: config.manualSpeakerIps,
    appTitle: config.appTitle,
  });

  await bootstrapAdmin(db, config);

  const sonos = new SonosController({ config, db });
  const sse = new SseHub();
  const scheduler = new ScheduleWorker({ db, sonos, sse });
  const streamProxy = new MediaStreamProxy({ config });

  // Wire live Sonos state & topology updates into SSE broadcasts
  sonos.on('state.updated', () => {
    sse.broadcast('state.updated', (role) => ({
      zones: sonos.getZones({ role }),
      speakerCount: sonos.getSpeakerCount(),
      timestamp: Date.now(),
    }));
  });

  sonos.on('topology.updated', () => {
    sse.broadcast('topology.updated', (role) => ({
      zones: sonos.getZones({ role }),
      speakerCount: sonos.getSpeakerCount(),
      timestamp: Date.now(),
    }));
  });

  const app = express();
  app.set('trust proxy', config.trustProxy);

  // Security headers via helmet (configured cleanly for both LAN HTTP & HTTPS reverse proxies)
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'"],
          manifestSrc: ["'self'"],
          workerSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          // Do not force HTTPS upgrades on LAN HTTP (Cloudflare/proxy handles HTTPS at the edge)
          upgradeInsecureRequests: null,
        },
      },
      hsts: false,
      crossOriginOpenerPolicy: false,
      originAgentCluster: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  if (config.corsOrigin) {
    app.use(
      cors({
        origin: config.corsOrigin.split(',').map((s) => s.trim()),
        credentials: true,
      })
    );
  }

  app.use(cookieParser());
  app.use(express.json({ limit: '256kb' }));

  // Public health check (no sensitive data)
  app.get('/health', (req, res) => {
    const dbOk = db.healthCheck();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ok' : 'degraded',
      db: dbOk,
      speakers: sonos.getSpeakerCount(),
    });
  });

  // Global /api/* burst rate limiter (240 req/min allows smooth slider dragging)
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please slow down.' },
  });
  app.use('/api', apiLimiter);

  const { requireAuth, requireAdmin } = createAuthMiddleware(db, config);

  // Auth routes (/api/auth/login is public; others requireAuth)
  app.use('/api/auth', createAuthRouter({ db, config, requireAuth }));

  // Token-gated LAN audio stream endpoint consumed directly by Sonos speakers
  // (YouTube audio & Intercom TTS announcements). Protected by 256-bit random tokens.
  const streamHandler = streamProxy.createHttpHandler();
  app.get('/api/stream/:token', streamHandler);
  app.head('/api/stream/:token', streamHandler);

  // Default-deny barrier: every remaining /api/* route requires an authenticated session
  app.use('/api', requireAuth);

  // Live SSE updates stream
  app.get('/api/events', (req, res) => {
    sse.addClient(req, res, (role) => ({
      zones: sonos.getZones({ role }),
      speakerCount: sonos.getSpeakerCount(),
      timestamp: Date.now(),
    }));
  });

  // SSRF-safe authenticated album art proxy
  app.get(
    '/api/art',
    createArtProxyHandler({ sonosManager: sonos, isMockMode: config.mockSonos })
  );

  // Feature routers
  app.use('/api', createZonesRouter({ sonos, db }));
  app.use('/api', createMediaRouter({ sonos, db, streamProxy, config, requireAdmin }));
  app.use('/api', createSchedulesRouter({ db, scheduler, sse, requireAdmin }));
  app.use('/api', createScenesRouter({ db, sonos, sse, requireAdmin }));
  app.use('/api', createAdminRouter({ db, sonos, sse, requireAdmin }));

  // Unknown /api/* routes return JSON 404
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Static PWA assets (ETag-revalidated so updated containers never mix old JS with new HTML)
  const publicDir = path.resolve(__dirname, '..', 'public');
  app.use(
    express.static(publicDir, {
      etag: true,
      maxAge: config.isProd ? '1d' : 0,
      setHeaders: (res, filePath) => {
        if (
          filePath.endsWith('.html') ||
          filePath.endsWith('.js') ||
          filePath.endsWith('.css') ||
          filePath.endsWith('.webmanifest')
        ) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  // SPA fallback for client routes
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  // Centralized error handler
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const upnpCode = Number(err && err.UpnpErrorCode);
    if (upnpCode) {
      const friendly =
        upnpCode === 701
          ? 'That playback action is not available right now on this speaker.'
          : upnpCode === 711 || upnpCode === 710
            ? 'Seek or skip is not supported for this stream.'
            : upnpCode === 714
              ? 'The requested media format is not supported by Sonos.'
              : err.UpnpErrorDescription || 'Sonos speaker rejected the request.';
      return res.status(409).json({ error: friendly, upnpCode });
    }

    const status = err.status || err.statusCode || 500;
    const message =
      status >= 500 && config.isProd
        ? 'Internal server error'
        : err.message || 'Internal server error';
    if (status >= 500) {
      console.error('[Error]', err);
    }
    return res.status(status).json({ error: message });
  });

  async function startServices() {
    await sonos.initialize();
    scheduler.start();
  }

  async function stopServices() {
    scheduler.stop();
    sse.closeAll();
    await sonos.shutdown();
    db.close();
  }

  return { app, db, sonos, sse, scheduler, startServices, stopServices };
}

module.exports = { createApp };
