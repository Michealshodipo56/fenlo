export function allowSameOriginPreview() {
  return process.env.FENLO_SAME_ORIGIN_PREVIEW === '1' && process.env.VERCEL_ENV !== 'production';
}

export function allowedOrigins() {
  const configured = (process.env.ALLOWED_ORIGINS || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  const host = process.env.VERCEL_URL || '';
  // Trust Vercel's deployment URL, not Host/Forwarded headers supplied by a request.
  if (allowSameOriginPreview() && process.env.VERCEL_ENV === 'preview' &&
      /^[a-z0-9-]+\.vercel\.app$/i.test(host)) configured.push(`https://${host}`);
  return configured;
}

export function corsOptions() {
  return {
    origin(origin, cb) {
      const allowed = allowedOrigins();
      if (!origin || allowed.includes(origin) ||
          (!process.env.VERCEL_ENV && ((allowed.length === 0 && origin === 'http://localhost:3000') || allowed.includes('*')))) {
        return cb(null, true);
      }
      return cb(new Error('CORS blocked'));
    },
    credentials: false,
    allowedHeaders: ['Content-Type', 'Authorization'],
    methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
  };
}
