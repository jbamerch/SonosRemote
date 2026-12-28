const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { validateJwtSecret } = require('../src/config');

describe('Production JWT_SECRET Startup Guard', () => {
  it('refuses to start in production when JWT_SECRET is missing', () => {
    assert.throws(
      () => validateJwtSecret({ NODE_ENV: 'production' }),
      /JWT_SECRET must be set/
    );
  });

  it('refuses to start in production when JWT_SECRET is shorter than 32 chars', () => {
    assert.throws(
      () =>
        validateJwtSecret({
          NODE_ENV: 'production',
          JWT_SECRET: 'short-random-secret-only-28c',
        }),
      /at least 32 characters/
    );
  });

  it('refuses to start in production when JWT_SECRET is a placeholder value', () => {
    assert.throws(
      () =>
        validateJwtSecret({
          NODE_ENV: 'production',
          JWT_SECRET: 'replace-with-at-least-32-chars-random-secret-key',
        }),
      /placeholder/
    );
    assert.throws(
      () =>
        validateJwtSecret({
          NODE_ENV: 'production',
          JWT_SECRET: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        }),
      /placeholder/
    );
  });

  it('accepts a strong >= 32-char secret in production', () => {
    const strong = '9f3c7e1a5b8d204f6e9a1c3d5b7f8e2a4c6d8f0b1e3a5c7d9f1b3d5e7a9c0e2f';
    assert.equal(
      validateJwtSecret({ NODE_ENV: 'production', JWT_SECRET: strong }),
      strong
    );
  });

  it('generates a random ephemeral secret in development when omitted', () => {
    const secret = validateJwtSecret({ NODE_ENV: 'development' });
    assert.equal(typeof secret, 'string');
    assert.ok(secret.length >= 64);
  });
});
