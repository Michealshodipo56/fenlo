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

      if (!/\.(pdf|docx|txt)$/i.test(req.file.originalname)) {
        return res.status(415).json({ error: 'Choose a PDF, DOCX, or TXT file.' });
      }
      const text = await parseUploadedFile(req.file.buffer, req.file.originalname);
      if (!text || text.length > 25000) {
        return res.status(422).json({ error: 'Choose a document with up to 25,000 characters of selectable text.' });
      }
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
