import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../src/config/env.js';
import { criteriaSuggestionSchema, searchInterpretationSchema } from '../../src/integrations/ai/ai.schemas.js';

// Não usa banco: garante o comportamento dos schemas Zod (defaults e coerções).
const base = { DATABASE_URL: 'mysql://u:p@localhost:3306/db', FILE_URL_SECRET: 'x'.repeat(40) };

test('booleans de ambiente: padrões e valores explícitos', () => {
  const d = loadConfig(base);
  assert.equal(d.session.secure, false);
  assert.equal(d.rateLimit.enabled, true);
  assert.equal(d.files.maxBytes, 5 * 1024 * 1024);
  const e = loadConfig({ ...base, COOKIE_SECURE: 'true', RATE_LIMIT_ENABLED: 'false' });
  assert.equal(e.session.secure, true);
  assert.equal(e.rateLimit.enabled, false);
});

test('configuração inválida é recusada', () => {
  assert.throws(() => loadConfig({ ...base, FILE_URL_SECRET: 'curto' }), /FILE_URL_SECRET/);
});

test('resposta da IA sem campos opcionais recebe os defaults internos', () => {
  const s = criteriaSuggestionSchema.parse({ criteria: [{ name: 'React', criterionType: 'REQUIRED' }] });
  assert.deepEqual(s.requirements, { skills: [], requirements: [] });
  assert.equal(s.criteria[0].weight, 1);
  const i = searchInterpretationSchema.parse({});
  assert.deepEqual(i.keywords, []);
  assert.deepEqual(i.filters, {});
});

test('arrays vindos de fora têm limite de tamanho', () => {
  const many = Array.from({ length: 100 }, () => ({ name: 'x', criterionType: 'REQUIRED' }));
  assert.equal(criteriaSuggestionSchema.safeParse({ criteria: many }).success, false);
});
