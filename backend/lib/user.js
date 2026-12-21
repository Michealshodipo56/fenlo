import { createRemoteJWKSet, jwtVerify } from 'jose';

export function createNeonVerifier(baseUrl, keySet) {
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
      !base.pathname.endsWith('/auth')) {
    throw new Error('Invalid Neon Auth URL');
  }
  // Pin the key source to the configured branch URL; never discover from a token.
  const keys = keySet ?? createRemoteJWKSet(new URL(base.href + '/.well-known/jwks.json'), {
    timeoutDuration: 3000,
  });
  return async (token) => {
    const { payload } = await jwtVerify(token, keys, {
      algorithms: ['EdDSA'],
      issuer: base.origin,
      audience: base.origin,
      requiredClaims: ['sub', 'iat', 'exp'],
      maxTokenAge: '15m',
      clockTolerance: 5,
    });
    if (payload.role !== 'authenticated' ||
        typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128 ||
        payload.sub !== payload.sub.trim() || payload.sub.startsWith('guest_')) {
      throw new Error('Invalid account identity');
    }
    return payload.sub;
  };
}

let cached;
function configuredVerifier() {
  const url = (process.env.NEON_AUTH_URL || '').trim().replace(/\/$/, '');
  if (!url) return null;
  if (cached?.url !== url) cached = { url, verify: createNeonVerifier(url) };
  return cached.verify;
}

export function authenticate(verify = null) {
  return async function (req, res, next) {
    res.set('Cache-Control', 'private, no-store');
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('Authorization') || '');
    if (!match || match[1].length > 8192) return res.status(401).json({ error: 'Sign in to continue.' });
    try {
      const validate = verify ?? configuredVerifier();
      if (!validate) return res.status(503).json({ error: 'Account service unavailable.' });
      req.userId = await validate(match[1]);
    } catch (err) {
      if (err?.code === 'ERR_JWKS_TIMEOUT' || err instanceof TypeError) {
        return res.status(503).json({ error: 'Account service unavailable.' });
      }
      return res.status(401).json({ error: 'Sign in again to continue.' });
    }
    next();
  };
}

// The only assignment to req.userId is the verified account subject.
export function requireUser(req, res, next) {
  if (!req.userId) return res.status(401).json({ error: 'Sign in to continue.' });
  next();
}
