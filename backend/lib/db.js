import pg from 'pg';

const { Pool } = pg;
let pool;

export const hasDb = () => Boolean(process.env.DATABASE_URL);
export const forceMemoryMode = () =>
  !hasDb() && !process.env.VERCEL_ENV && process.env.VERCEL !== '1' &&
  process.env.NODE_ENV !== 'production' && ['1', 'true'].includes(process.env.MEMORY_MODE);

export function getPool() {
  if (!hasDb()) return null;
  if (!pool) {
    const url = new URL(process.env.DATABASE_URL);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    const useTls = !local || process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL_ENV);
    // URL SSL flags override the Pool ssl object. Pin certificate validation.
    if (useTls) {
      for (const param of ['sslmode', 'ssl', 'sslcert', 'sslkey', 'sslrootcert', 'uselibpqcompat']) {
        url.searchParams.delete(param);
      }
      url.searchParams.set('sslmode', 'verify-full');
    }
    pool = new Pool({
      connectionString: url.href,
      ...(useTls ? { ssl: { rejectUnauthorized: true } } : {}),
      max: 5, connectionTimeoutMillis: 5000, statement_timeout: 6000,
    });
    pool.on('error', () => console.error('Fenlo database idle connection lost'));
  }
  return pool;
}

export async function pingDb() {
  try {
    const pool = getPool();
    if (!pool) return { connected: false };
    await pool.query('SELECT 1 FROM submissions LIMIT 0');
    await pool.query('SELECT 1 FROM usage LIMIT 0');
    return { connected: true };
  } catch {
    return { connected: false };
  }
}

export async function query(text, params = []) {
  const pool = getPool();
  if (!pool) throw new Error('Database not configured');
  return pool.query(text, params);
}

export async function inTransaction(fn) {
  const pool = getPool();
  if (!pool) throw new Error('Database not configured');
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    throw err;
  } finally {
    client.release(discard);
  }
}
