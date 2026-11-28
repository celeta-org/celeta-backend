// Importa a lib diretamente: o index do pdf-parse 1.x executa um modo de debug.
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

/** Extrai o texto de um PDF. Lança erro se o arquivo não puder ser lido. */
export async function extractPdfText(buffer) {
  const data = await pdfParse(buffer);
  return (data.text ?? '').replace(/\u0000/g, '').trim();
}
