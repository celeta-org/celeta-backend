import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export const newId = () => randomUUID();

/** Token de sessão aleatório (256 bits), enviado só no cookie. */
export const newSessionToken = () => randomBytes(32).toString('base64url');

/** SHA-256 hex: único valor do token persistido no banco. */
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

/**
 * Token de URL assinada para arquivos: base64url(json).base64url(hmac).
 * Carrega a storage key e a expiração; não carrega dado pessoal.
 */
export function signFileToken({ storageKey, expiresAt }, secret) {
  const payload = Buffer.from(JSON.stringify({ k: storageKey, e: expiresAt })).toString('base64url');
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyFileToken(token, secret, now = Date.now()) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof data.k !== 'string' || typeof data.e !== 'number') return null;
    if (data.e < now) return null;
    return { storageKey: data.k, expiresAt: data.e };
  } catch {
    return null;
  }
}

/** Rótulo opaco e estável para a fase cega: "Candidato #A7F3". */
export function pseudonym(applicationId) {
  return `Candidato #${createHash('sha256').update(applicationId).digest('hex').slice(0, 4).toUpperCase()}`;
}
