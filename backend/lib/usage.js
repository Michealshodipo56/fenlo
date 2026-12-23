import { forceMemoryMode, inTransaction, query } from './db.js';
import { memoryGetUsage } from './memory-store.js';

export const useMemory = forceMemoryMode;
const PERIOD = "date_trunc('month', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'";

export function positiveInt(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number <= 1_000_000 ? number : null;
}

export function quotaConfiguration() {
  const accountCap = positiveInt(process.env.FENLO_GENERATION_MONTHLY_CAP);
  const globalCap = positiveInt(process.env.FENLO_GENERATION_GLOBAL_MONTHLY_CAP);
  return accountCap && globalCap && accountCap <= globalCap ? { accountCap, globalCap } : null;
}

function publicUsage(count, limit) {
  // Prior versions let clients choose their own plan. Do not trust those legacy values
  // as billing evidence, and do not modify historical plan rows here.
  return { count, plan: 'free', limit, remaining: Math.max(0, limit - count) };
}

export async function getUsage(userId, limitOverride = null) {
  if (useMemory()) return memoryGetUsage(userId);
  const limit = limitOverride ?? positiveInt(process.env.FENLO_GENERATION_MONTHLY_CAP) ??
    positiveInt(process.env.FREE_TIER_LIMIT) ?? 10;
  const { rows } = await query(
    `SELECT CASE WHEN reset_at >= ${PERIOD} THEN GREATEST(COALESCE(count, 0), 0) ELSE 0 END AS count
     FROM usage WHERE user_id = $1`, [userId],
  );
  return publicUsage(rows[0]?.count ?? 0, limit);
}

export class GenerationLimit extends Error {}

export async function reserveGeneration(userId, { accountCap, globalCap, guestPoolCap = null }) {
  return inTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO usage (user_id, count, plan, reset_at) VALUES ($1, 1, 'free', ${PERIOD})
       ON CONFLICT (user_id) DO UPDATE SET
         count = (CASE WHEN usage.reset_at >= ${PERIOD} THEN GREATEST(COALESCE(usage.count, 0), 0) ELSE 0 END) + 1,
         reset_at = ${PERIOD}
       WHERE usage.reset_at IS NULL OR usage.reset_at < ${PERIOD} OR COALESCE(usage.count, 0) < $2
       RETURNING count, to_char(reset_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS period`, [userId, accountCap],
    );
    if (!rows.length) throw new GenerationLimit('Your monthly generation limit has been reached.');
    const { count, period } = rows[0];
    if (guestPoolCap !== null) {
      const pool = await client.query(
        `INSERT INTO usage (user_id, count, plan, reset_at) VALUES ('guest_pool_generation', 1, 'free', ${PERIOD})
         ON CONFLICT (user_id) DO UPDATE SET
           count = (CASE WHEN usage.reset_at >= ${PERIOD} THEN GREATEST(COALESCE(usage.count, 0), 0) ELSE 0 END) + 1,
           reset_at = ${PERIOD}
         WHERE usage.reset_at IS NULL OR usage.reset_at < ${PERIOD} OR COALESCE(usage.count, 0) < $1
         RETURNING count`, [guestPoolCap],
      );
      if (!pool.rows.length) throw new GenerationLimit('The guest generation limit has been reached. Sign in to continue.');
    }
    const budget = await client.query(
      `INSERT INTO fenlo_generation_budget (period, count) VALUES ($1::date, 1)
       ON CONFLICT (period) DO UPDATE SET count=fenlo_generation_budget.count + 1
       WHERE fenlo_generation_budget.count < $2 RETURNING count`, [period, globalCap],
    );
    if (!budget.rows.length) throw new GenerationLimit('Fenlo’s monthly generation limit has been reached.');
    return { userId, period, usage: publicUsage(count, accountCap) };
  });
}

// Reservation counts attempts against the hard global provider budget, including errors,
// since providers may bill a request that timed out. Only refund the student's credit.
export async function releaseAccountReservation({ userId, period }) {
  await query(
    `UPDATE usage SET count = GREATEST(count - 1, 0)
     WHERE user_id=$1 AND (reset_at AT TIME ZONE 'UTC')::date=$2::date`, [userId, period],
  );
}

export async function pingBudget() {
  try { await query('SELECT 1 FROM fenlo_generation_budget LIMIT 0'); return true; }
  catch { return false; }
}
