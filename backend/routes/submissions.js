import { Router } from 'express';
import { listSubmissions, getSubmission, updateSubmissionOutput } from '../lib/submissions.js';
import { createGenerationService, generationError, MAX_INPUT } from '../lib/generation.js';
import { requireUser } from '../lib/user.js';

export function createSubmissionsRouter({ generate = createGenerationService() } = {}) {
  const router = Router();

  router.get('/', requireUser, async (req, res) => {
    try {
      const submissions = await listSubmissions(req.userId);
      res.json({ submissions });
    } catch (err) {
      console.error('list submissions error:', err?.code || err?.name || 'unknown');
      res.status(503).json({ error: 'Failed to load history' });
    }
  });

  router.get('/:id', requireUser, async (req, res) => {
    try {
      const submission = await getSubmission(req.userId, req.params.id);
      if (!submission) {
        return res.status(404).json({ error: 'Submission not found' });
      }
      res.json({ submission });
    } catch (err) {
      console.error('get submission error:', err?.code || err?.name || 'unknown');
      res.status(503).json({ error: 'Failed to load submission' });
    }
  });

  router.post('/:id/regenerate', requireUser, async (req, res) => {
    try {
      const submission = await getSubmission(req.userId, req.params.id);
      if (!submission) {
        return res.status(404).json({ error: 'Submission not found' });
      }

      if (typeof submission.input !== 'string' || submission.input.length > MAX_INPUT) {
        return res.status(400).json({ error: 'Saved assignment exceeds the generation size limit.' });
      }
      const result = await generate({
        userId: req.userId, text: submission.input, mode: submission.mode,
        save: output => updateSubmissionOutput(req.userId, submission.id, output),
      });
      res.json(result);
    } catch (err) {
      return generationError(err, res);
    }
  });

  return router;
}
