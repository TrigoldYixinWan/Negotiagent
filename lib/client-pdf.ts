'use client';

export async function extractDocumentText(file: File) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'txt' || extension === 'md') return file.text();
  if (extension === 'docx') {
    const mammothModule = await import('mammoth');
    const result = await mammothModule.default.extractRawText({
      arrayBuffer: await file.arrayBuffer(),
    });
    const extractionError = result.messages.find((message) => message.type === 'error');
    if (extractionError) {
      throw new Error(`DOCX text extraction failed: ${extractionError.message}`);
    }
    const text = result.value
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!text) {
      throw new Error('No searchable text was found in the DOCX document.');
    }
    return text;
  }
  if (extension !== 'pdf') {
    throw new Error('Only PDF, DOCX, TXT, and MD files are supported.');
  }

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
  }).promise;
  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .trim();
    pages.push(`[Page ${pageNumber}]\n${text}`);
  }

  return pages.join('\n\n');
}
