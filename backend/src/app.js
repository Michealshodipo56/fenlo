import express from 'express';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import cors from 'cors';
import { allowedOrigins, allowSameOriginPreview, corsOptions } from '../lib/cors.js';
import { authenticate } from '../lib/user.js';
import { pingBudget } from '../lib/usage.js';
import { createGenerationService, providerReady } from '../lib/generation.js';
import { pingDb } from '../lib/db.js';
import { createGenerateRouter } from '../routes/generate.js';
import { createParseRouter } from '../routes/parse.js';
import exportRouter from '../routes/export.js';
import { createSubmissionsRouter } from '../routes/submissions.js';
import usageRouter from '../routes/usage.js';

function previewAllows(req) {
  const secret = process.env.FENLO_PREVIEW_SMOKE_TOKEN;
  const header = req.get('Authorization') || '';
  if (process.env.VERCEL_ENV !== 'preview' ||
      !secret || !/^\/api\/(parse|export)\/?$/.test(req.path) ||
      req.method !== 'POST' || process.env.DATABASE_URL ||
      process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY ||
      !header.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(secret);
  return expected.length >= 32 && provided.length === expected.length &&
    timingSafeEqual(provided, expected);
}

export function createApp({ verificationOnly = false, verify = null,
  hosted = false, generate = createGenerationService() } = {}) {
  const app = express();
  if (allowSameOriginPreview() && process.env.VERCEL !== '1') {
    // Standalone reproduction only. Vercel serves public/ itself and rewrites
    // the fixed SPA routes from vercel.json before the function.
    const dir = fileURLToPath(new URL('../public/', import.meta.url));
    app.use(express.static(dir, { index: 'index.html', redirect: false }));
    app.get(['/submit', '/history', '/pricing', '/about', '/result/:id'],
      (_req, res, next) => res.sendFile('index.html', { root: dir }, err => { if (err) next(err); }));
    app.get('/og-cover.jpg',
      (_req, res, next) => res.sendFile('assets/img/og-cover.jpg', { root: dir }, err => { if (err) next(err); }));
  }
  app.use(cors(corsOptions()));
  const verifyAccount = authenticate(verify);
  const hostedAccountsEnabled = () => (
    (process.env.VERCEL_ENV === 'preview' && process.env.FENLO_ACCOUNTS_PREVIEW === '1') ||
    (process.env.VERCEL_ENV === 'production' && process.env.FENLO_ACCOUNTS_PRODUCTION === '1')
  ) && Boolean(process.env.NEON_AUTH_URL) && Boolean(process.env.DATABASE_URL) &&
    allowedOrigins().length > 0 && !allowedOrigins().includes('*');
  app.use((req, res, next) => {
    if (req.method === 'GET' && req.path === '/health') return next();
    if (verificationOnly && previewAllows(req)) return next();
    if (verificationOnly && !hostedAccountsEnabled()) {
      return res.status(503).json({ error: 'Fenlo preview is not configured for this operation.' });
    }
    return verifyAccount(req, res, next);
  });
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    if (verificationOnly && !hostedAccountsEnabled()) {
      return res.json({ ok: true, service: 'fenlo-api', mode: 'verification-only', ready: false });
    }
    const db = await pingDb();
    if (hosted) {
      return res.status(db.connected ? 200 : 503).json({
        ok: db.connected, service: 'fenlo-api',
        mode: process.env.VERCEL_ENV === 'production' ? 'accounts-production' : 'accounts-preview',
        ready: db.connected, generationReady: db.connected && providerReady() && await pingBudget(),
      });
    }
    res.json({ ok: db.connected, service: 'fenlo-api', db: { connected: db.connected } });
  });

  app.use('/api/generate', createGenerateRouter(generate));
  app.use('/api/parse', createParseRouter(verificationOnly ? 4 : 10));
  app.use('/api/export', exportRouter);
  app.use('/api/submissions', createSubmissionsRouter({ generate }));
  app.use('/api/usage', usageRouter);

  app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err, _req, res, _next) => {
    if (err?.message?.startsWith('CORS blocked')) {
      return res.status(403).json({ error: 'Origin not allowed.' });
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File exceeds the upload size limit.' });
    }
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    console.error('Fenlo request failed', err?.code || err?.name || 'unknown');
    res.status(500).json({ error: 'Request failed.' });
  });
  return app;
}

// Native Vercel Express entrypoint. The legacy server opts in to its own full app.
export default createApp({ verificationOnly: true, hosted: true });
