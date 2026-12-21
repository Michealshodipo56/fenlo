import mammoth from 'mammoth';

export async function parseUploadedFile(buffer, filename, mimeType) {
  const ext = (filename || '').split('.').pop()?.toLowerCase();

  if (ext === 'txt' || mimeType === 'text/plain') {
    return buffer.toString('utf8');
  }

  if (ext === 'docx' || mimeType?.includes('wordprocessingml')) {
    const result = await mammoth.extractRawText({ buffer });
    return result.value || '';
  }

  if (ext === 'pdf' || mimeType === 'application/pdf') {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: Uint8Array.from(buffer), isEvalSupported: false });
    try {
      const result = await parser.getText();
      return result.text || '';
    } finally {
      await parser.destroy();
    }
  }

  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext) || mimeType?.startsWith('image/')) {
    return `[Image file: ${filename}]\n\nOCR text extraction requires a cloud OCR API (e.g. Google Vision, Tesseract). For now, please paste the assignment text manually or upload a PDF/DOCX with selectable text.`;
  }

  throw new Error(`Unsupported file type: ${ext || mimeType}`);
}
