import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { createGenerationService, generationError, MAX_INPUT } from '../lib/generation.js';
import { createSubmission, truncateTitle } from '../lib/submissions.js';
import { requireUser } from '../lib/user.js';

export function createGenerateRouter(generate = createGenerationService()) {
  const router = Router();
  router.post('/', requireUser, async (req, res) => {
    const { text, mode = 'full', fileName } = req.body || {};
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_INPUT) {
      return res.status(400).json({ error: `Assignment text must contain 1–${MAX_INPUT} characters.` });
    }
    if (!['full', 'direct'].includes(mode) || (fileName != null &&
        (typeof fileName !== 'string' || fileName.length > 255))) {
      return res.status(400).json({ error: 'Invalid mode or file name.' });
    }

    const userId = req.userId;
    const input = text.trim();
    try {
      const result = await generate({ userId, text: input, mode, save: output =>
        createSubmission({ id: randomUUID(), userId, title: truncateTitle(input),
          input, output, mode, fileName: fileName || null }),
      });
      res.json(result);
    } catch (err) {
      return generationError(err, res);
    }
  });
  return router;
}
