import { hasDb } from './db.js';
import { generateContent, GenerationProviderError, providerConfiguration } from './ai.js';
import { GenerationLimit, quotaConfiguration, releaseAccountReservation, reserveGeneration } from './usage.js';

export const providerReady = () => hasDb() && Boolean(providerConfiguration() && quotaConfiguration());
export const MAX_INPUT = 25000;

export class GenerationUnavailable extends Error {}

export function createGenerationService({ ask = generateContent } = {}) {
  return async function generate({ userId, text, mode, save, guestQuota = null }) {
    const provider = providerConfiguration();
    const baseQuota = quotaConfiguration();
    const quota = guestQuota && baseQuota ? { accountCap: Math.min(guestQuota.accountCap, baseQuota.accountCap), globalCap: baseQuota.globalCap, guestPoolCap: Math.min(guestQuota.poolCap, baseQuota.globalCap) } : baseQuota;
    if (!provider || !quota || !hasDb()) {
      throw new GenerationUnavailable('Generation is not configured.');
    }
    const credit = await reserveGeneration(userId, quota);
    let saved = false;
    try {
      const content = await ask({ text, mode, provider });
      const submission = await save(content);
      if (!submission) throw new Error('Submission could not be saved');
      saved = true;
      return { content, mode, submission, usage: credit.usage };
    } finally {
      if (!saved) {
        // A database outage may prevent recovery. Leaving one conservative charge
        // is preferred to silently retrying or spending without a reservation.
        await releaseAccountReservation(credit).catch(() => console.error('Fenlo account credit release deferred'));
      }
    }
  };
}

export function generationError(err, res) {
  if (err instanceof GenerationLimit) return res.status(429).json({ error: err.message });
  if (err instanceof GenerationUnavailable) return res.status(503).json({ error: err.message });
  if (err instanceof GenerationProviderError) return res.status(502).json({ error: err.message });
  console.error('Fenlo generation unavailable', err?.code || err?.name || 'unknown');
  return res.status(503).json({ error: 'Generation temporarily unavailable.' });
}
