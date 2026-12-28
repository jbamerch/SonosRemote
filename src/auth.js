const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const BCRYPT_ROUNDS = 12;

async function hashPassword(password) {
  return bcrypt.hash(String(password), BCRYPT_ROUNDS);
}

async function verifyPassword(password, hash) {
  if (!password || !hash) return false;
  return bcrypt.compare(String(password), String(hash));
}

function signToken(user, config) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn || '14d' }
  );
}

function verifyToken(token, config) {
  return jwt.verify(token, config.jwtSecret);
}

function resolveCookieSecure(req, config) {
  if (config.cookieSecure === true) return true;
  if (config.cookieSecure === false) return false;
  if (!req) return Boolean(config.isProd);
  const proto = String(req.headers && req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return Boolean(req.secure || proto === 'https');
}

function setAuthCookie(res, token, config, req) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: resolveCookieSecure(req, config),
    path: '/',
    maxAge: 14 * 24 * 60 * 60 * 1000,
  });
}

function clearAuthCookie(res, config, req) {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: resolveCookieSecure(req, config),
    path: '/',
  });
}

async function bootstrapAdmin(db, config) {
  if (db.countUsers() > 0) return false;
  const passwordHash = await hashPassword(config.adminPassword);
  db.createUser({
    name: config.adminName,
    email: config.adminEmail,
    passwordHash,
    role: 'admin',
    isActive: 1,
  });
  db.addAuditLog({
    userName: 'System',
    action: 'auth.bootstrap',
    summary: `Bootstrapped initial admin account (${config.adminEmail})`,
  });
  return true;
}

function createAuthMiddleware(db, config) {
  function requireAuth(req, res, next) {
    const token = req.cookies && req.cookies[config.cookieName];
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      const payload = verifyToken(token, config);
      const user = db.getUserById(payload.sub);
      if (!user || !user.is_active) {
        clearAuthCookie(res, config, req);
        return res.status(401).json({ error: 'Account disabled or not found' });
      }
      req.user = {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      };
      return next();
    } catch {
      clearAuthCookie(res, config, req);
      return res.status(401).json({ error: 'Invalid or expired session' });
    }
  }

  function requireAdmin(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Admin privileges required' });
    }
    return next();
  }

  return { requireAuth, requireAdmin };
}

module.exports = {
  BCRYPT_ROUNDS,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  setAuthCookie,
  clearAuthCookie,
  bootstrapAdmin,
  createAuthMiddleware,
};
