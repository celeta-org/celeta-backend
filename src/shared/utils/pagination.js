/**
 * Paginação por cursor opaco: { items, nextCursor }.
 * O cursor codifica o deslocamento; simples e suficiente para o MVP.
 */
export function decodeCursor(cursor) {
  if (!cursor) return 0;
  const n = Number.parseInt(Buffer.from(String(cursor), 'base64url').toString('utf8'), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function encodeCursor(offset) {
  return Buffer.from(String(offset)).toString('base64url');
}

/** Recebe limite+1 linhas e devolve a página e o próximo cursor. */
export function page(rows, offset, limit, map = (x) => x) {
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map(map);
  return { items, nextCursor: hasMore ? encodeCursor(offset + limit) : null };
}
