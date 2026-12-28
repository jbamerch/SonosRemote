const path = require('path');
const crypto = require('crypto');

const PLACEHOLDER_SECRETS = new Set([
  'changeme',
  'change-me',
  'secret',
  'jwt-secret',
  'your-secret',
  'your-secret-key',
  'supersecret',
  'replace-me',
  'replace-with-at-least-32-chars-random-secret-key',
  'default-secret',
  'password',
  '12345678901234567890123456789012',
]);

function isPlaceholderSecret(secret) {
  if (typeof secret !== 'string') return true;
  const trimmed = secret.trim();
  const lower = trimmed.toLowerCase();
  if (PLACEHOLDER_SECRETS.has(lower)) return true;
  if (/^(change|replace|your|example|placeholder|default|test|dev)[-_]?/i.test(lower)) {
    return true;
  }
  if (/^(.)\1{15,}$/.test(trimmed)) return true;
  return false;
}

/**
 * Validates JWT_SECRET. In production, refuses to start if missing, < 32 chars,
 * or looks like a placeholder value. In development/test, generates an ephemeral
 * secret if omitted so local dev works smoothly.
 */
function validateJwtSecret(env = process.env) {
  const nodeEnv = (env.NODE_ENV || 'development').toLowerCase();
  const secret = (env.JWT_SECRET || '').trim();

  if (nodeEnv === 'production') {
    if (!secret) {
      throw new Error(
        'FATAL: JWT_SECRET must be set when NODE_ENV=production (minimum 32 characters).'
      );
    }
    if (secret.length < 32) {
      throw new Error(
        `FATAL: JWT_SECRET must be at least 32 characters in production (got ${secret.length}).`
      );
    }
    if (isPlaceholderSecret(secret)) {
      throw new Error(
        'FATAL: JWT_SECRET appears to be a placeholder value. Generate a strong secret with: openssl rand -hex 32'
      );
    }
    return secret;
  }

  if (secret && secret.length >= 16) {
    return secret;
  }

  return crypto.randomBytes(32).toString('hex');
}

function parseSpeakerIps(raw) {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(/[\s,;]+/)
    .map((ip) => ip.trim())
    .filter((ip) => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip));
}

function parseTrustProxy(raw) {
  if (raw === undefined || raw === null || raw === '') return 1;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : raw;
}

function loadConfig(env = process.env) {
  const nodeEnv = (env.NODE_ENV || 'development').toLowerCase();
  const isProd = nodeEnv === 'production';
  const jwtSecret = validateJwtSecret(env);

  const defaultDbPath = isProd
    ? '/app/data/sonosremote.db'
    : path.resolve(process.cwd(), 'data', 'sonosremote.db');

  return {
    nodeEnv,
    isProd,
    port: Number(env.PORT) || 3050,
    host: env.HOST || '0.0.0.0',
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    jwtSecret,
    jwtExpiresIn: env.JWT_EXPIRES_IN || '14d',
    cookieName: 'sonosremote_token',
    // 'auto' sets Secure=true on HTTPS/Cloudflare Tunnel and Secure=false on direct LAN HTTP
    cookieSecure:
      env.COOKIE_SECURE !== undefined && env.COOKIE_SECURE !== ''
        ? env.COOKIE_SECURE === 'true'
        : 'auto',
    adminName: env.ADMIN_NAME || 'Admin',
    adminEmail: (env.ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD || 'ChangeMe123!',
    timezone: env.TZ || 'America/Toronto',
    appTitle: env.APP_TITLE || 'SonosRemote',
    manualSpeakerIps: parseSpeakerIps(env.SONOS_SPEAKER_IPS || ''),
    discoveryTimeoutMs: Math.max(2000, Number(env.SONOS_DISCOVERY_TIMEOUT_MS) || 8000),
    mockSonos: String(env.MOCK_SONOS || '').toLowerCase() === 'true',
    dbPath: env.DB_PATH || defaultDbPath,
    corsOrigin: (env.CORS_ORIGIN || '').trim(),
    publicLanHost: (env.PUBLIC_LAN_HOST || '').trim(),
  };
}

module.exports = {
  loadConfig,
  validateJwtSecret,
  isPlaceholderSecret,
  parseSpeakerIps,
};
