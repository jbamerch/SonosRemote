const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  verifyPassword,
  hashPassword,
  signToken,
  setAuthCookie,
  clearAuthCookie,
} = require('../auth');

function createAuthRouter({ db, config, requireAuth }) {
  const router = express.Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many failed login attempts. Please wait 15 minutes and try again.',
    },
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const password = String((req.body && req.body.password) || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = db.getUserByEmail(email);
    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = signToken(user, config);
    setAuthCookie(res, token, config, req);

    db.addAuditLog({
      userId: user.id,
      userName: user.name,
      action: 'auth.login',
      summary: `Signed in (${user.role})`,
    });

    const settings = db.getAllSettings();
    return res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      app: {
        title: settings.app_title || config.appTitle,
        timezone: settings.timezone || config.timezone,
        defaultRoomId: settings.default_room_id || '',
        mockMode: config.mockSonos,
      },
    });
  });

  router.post('/logout', requireAuth, (req, res) => {
    clearAuthCookie(res, config, req);
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'auth.logout',
      summary: 'Signed out',
    });
    return res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    const settings = db.getAllSettings();
    return res.json({
      user: req.user,
      app: {
        title: settings.app_title || config.appTitle,
        timezone: settings.timezone || config.timezone,
        defaultRoomId: settings.default_room_id || '',
        mockMode: config.mockSonos,
      },
    });
  });

  router.post('/password', requireAuth, async (req, res) => {
    const currentPassword = String((req.body && req.body.currentPassword) || '');
    const newPassword = String((req.body && req.body.newPassword) || '');

    if (!currentPassword || newPassword.length < 6) {
      return res
        .status(400)
        .json({ error: 'Current password and a new password (min 6 chars) are required' });
    }

    const fullUser = db.getUserById(req.user.id);
    const valid = await verifyPassword(currentPassword, fullUser.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    const passwordHash = await hashPassword(newPassword);
    db.updateUser(req.user.id, { passwordHash });
    db.addAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      action: 'auth.password',
      summary: 'Updated own password',
    });
    return res.json({ ok: true });
  });

  return router;
}

module.exports = { createAuthRouter };
