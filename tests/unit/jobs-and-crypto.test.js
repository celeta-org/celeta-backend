import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedTransitions, isPdfBuffer, slugify } from '../../src/domain/jobs.js';
import { hashToken, pseudonym, signFileToken, verifyFileToken } from '../../src/shared/utils/crypto.js';
import { decodeCursor, encodeCursor, page } from '../../src/shared/utils/pagination.js';

const SECRET = 'x'.repeat(40);

test('slug normaliza acentos e adiciona sufixo', () => {
  assert.equal(slugify('Desenvolvedor(a) Front-end Júnior!', 'abc123'), 'desenvolvedor-a-front-end-junior-abc123');
  assert.equal(slugify('###', 'ff00aa'), 'vaga-ff00aa');
});

test('transições permitidas da candidatura', () => {
  assert.deepEqual(allowedTransitions('IN_REVIEW'), ['ADVANCED', 'NOT_SELECTED']);
  assert.deepEqual(allowedTransitions('ADVANCED'), ['NOT_SELECTED']);
  assert.deepEqual(allowedTransitions('NOT_SELECTED'), []);
});

test('assinatura de PDF', () => {
  assert.equal(isPdfBuffer(Buffer.from('%PDF-1.4 ...')), true);
  assert.equal(isPdfBuffer(Buffer.from('MZ executável')), false);
  assert.equal(isPdfBuffer('%PDF-1.4'), false);
});

test('URL assinada: válida, adulterada e expirada', () => {
  const key = '3f1c2b4a-1111-4222-8333-944455556666.pdf';
  const token = signFileToken({ storageKey: key, expiresAt: Date.now() + 60_000 }, SECRET);
  assert.equal(verifyFileToken(token, SECRET).storageKey, key);
  assert.equal(verifyFileToken(token, 'y'.repeat(40)), null);
  assert.equal(verifyFileToken(`${token}x`, SECRET), null);
  const old = signFileToken({ storageKey: key, expiresAt: Date.now() - 1 }, SECRET);
  assert.equal(verifyFileToken(old, SECRET), null);
  assert.equal(verifyFileToken('sem-ponto', SECRET), null);
});

test('hash do token de sessão é SHA-256 hex (64 caracteres)', () => {
  assert.match(hashToken('abc'), /^[0-9a-f]{64}$/);
});

test('pseudônimo é opaco e estável', () => {
  const id = '6a0f6c1e-3b0a-4f4e-9a55-0c8d5f2e1a10';
  assert.match(pseudonym(id), /^Candidato #[0-9A-F]{4}$/);
  assert.equal(pseudonym(id), pseudonym(id));
});

test('paginação por cursor', () => {
  assert.equal(decodeCursor(encodeCursor(40)), 40);
  assert.equal(decodeCursor('lixo!!'), 0);
  const p = page([1, 2, 3], 0, 2);
  assert.deepEqual(p.items, [1, 2]);
  assert.equal(decodeCursor(p.nextCursor), 2);
  assert.equal(page([1], 0, 2).nextCursor, null);
});
