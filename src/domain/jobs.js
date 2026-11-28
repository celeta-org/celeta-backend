import { randomBytes } from 'node:crypto';

/** Slug público: título normalizado + sufixo aleatório curto para garantir unicidade. */
export function slugify(title, suffix = randomBytes(3).toString('hex')) {
  const base = String(title)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 160)
    .replace(/-+$/g, '');
  return `${base || 'vaga'}-${suffix}`;
}

/**
 * Transições de status de candidatura que o contratante pode executar.
 * ADVANCED é feito por POST .../avancar (também muda a fase para IDENTIFIED).
 */
export function allowedTransitions(status) {
  switch (status) {
    case 'IN_REVIEW':
      return ['ADVANCED', 'NOT_SELECTED'];
    case 'ADVANCED':
      return ['NOT_SELECTED'];
    default:
      return [];
  }
}

/** Assinatura de PDF: os arquivos começam com "%PDF-". */
export function isPdfBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
}
