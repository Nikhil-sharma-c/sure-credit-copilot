/**
 * Extract text from a text-selectable PDF, entirely in the browser.
 * pdf.js is loaded on demand so the first paint stays light.
 */
export async function extractPdfText(data: ArrayBuffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  const pdf = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items) {
      if ('str' in item) {
        text += item.str;
        text += item.hasEOL ? '\n' : ' ';
      }
    }
    pages.push(text);
  }

  await pdf.destroy();
  return pages.join('\n');
}
