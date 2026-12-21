import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import cors from 'cors';
import { corsOptions } from '../lib/cors.js';
import { pingDb } from '../lib/db.js';
import generateRouter from '../routes/generate.js';
import { createParseRouter } from '../routes/parse.js';
import exportRouter from '../routes/export.js';
import submissionsRouter from '../routes/submissions.js';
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

export function createApp({ verificationOnly = false } = {}) {
  const app = express();
  app.use(cors(corsOptions()));
  if (verificationOnly) {
    // Default deny, including ways Express might normalize a route to a match.
    app.use((req, res, next) => {
      if ((req.method === 'GET' && req.path === '/health') || previewAllows(req)) return next();
      return res.status(503).json({ error: 'Fenlo preview is not configured for this operation.' });
    });
  }
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    if (verificationOnly) {
      return res.json({ ok: true, service: 'fenlo-api', mode: 'verification-only', ready: false });
    }
    const db = await pingDb();
    res.json({ ok: true, service: 'fenlo-api', db });
  });

  app.use('/api/generate', generateRouter);
  app.use('/api/parse', createParseRouter(verificationOnly ? 4 : 10));
  app.use('/api/export', exportRouter);
  app.use('/api/submissions', submissionsRouter);
  app.use('/api/usage', usageRouter);

  app.use((err, _req, res, next) => {
    if (err?.message?.startsWith('CORS blocked')) {
      return res.status(403).json({ error: err.message });
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File exceeds the upload size limit.' });
    }
    next(err);
  });
  return app;
}

// Native Vercel Express entrypoint. The legacy server opts in to its own full app.
export default createApp({ verificationOnly: true });
