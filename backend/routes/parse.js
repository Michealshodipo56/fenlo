import { Router } from 'express';
import multer from 'multer';
import { parseUploadedFile } from '../lib/parse.js';

export function createParseRouter(maxMiB = 10) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxMiB * 1024 * 1024 },
  });

  const router = Router();

  router.post('/', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }

      const text = await parseUploadedFile(req.file.buffer, req.file.originalname, req.file.mimetype);
      if (!text.trim()) {
        return res.status(400).json({ error: 'Could not extract text from file' });
      }

      res.json({ text, filename: req.file.originalname });
    } catch (err) {
      console.error('parse error:', err?.code || err?.name || 'unknown');
      res.status(500).json({ error: 'Parse failed' });
    }
  });

  return router;
}
