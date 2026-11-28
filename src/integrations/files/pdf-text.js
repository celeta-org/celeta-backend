import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const require = createRequire(import.meta.url);
const pdfjsDir = path.dirname(require.resolve('pdfjs-dist/package.json'));
const standardFontDataUrl = `${pathToFileURL(path.join(pdfjsDir, 'standard_fonts')).href}/`;

/**
 * Extrai o texto de um PDF com o pdf.js oficial, no próprio processo, sem
 * executar código do documento. Lança erro se o arquivo não puder ser lido.
 */
export async function extractPdfText(buffer, { maxPages = 20 } = {}) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    standardFontDataUrl,
    disableFontFace: true,
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n += 1) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let text = '';
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        text += item.str;
        if (item.hasEOL) text += '\n';
      }
      pages.push(text);
    }
    return pages.join('\n').replace(/\u0000/g, '').trim();
  } finally {
    await task.destroy();
  }
}
