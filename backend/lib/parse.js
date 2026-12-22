import mammoth from 'mammoth';

export async function parseUploadedFile(buffer, filename) {
  const ext = (filename || '').split('.').pop()?.toLowerCase();

  if (ext === 'txt') {
    return buffer.toString('utf8');
  }

  if (ext === 'docx') {
    const result = await mammoth.extractRawText({ buffer });
    return result.value || '';
  }

  if (ext === 'pdf') {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: Uint8Array.from(buffer), isEvalSupported: false });
    try {
      const result = await parser.getText();
      return result.text || '';
    } finally {
      await parser.destroy();
    }
  }

}
