import { Router } from 'express';
import { getUsage } from '../lib/usage.js';
import { requireUser } from '../lib/user.js';

const router = Router();

router.get('/', requireUser, async (req, res) => {
  try {
    const usage = await getUsage(req.userId);
    res.json(usage);
  } catch (err) {
    console.error('usage error:', err?.code || err?.name || 'unknown');
    res.status(503).json({ error: 'Failed to load usage' });
  }
});

// Entitlements come from billing or admin provisioning, not a client's choice.
router.post('/plan', requireUser, (_req, res) => {
  res.status(403).json({ error: 'Self-service plan changes are not available.' });
});

export default router;
