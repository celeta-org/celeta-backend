import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, computeScore, evaluateScreening, normalizeEvaluations } from '../../src/domain/screening.js';

const criteria = [
  { id: 'r1', criterionType: 'REQUIRED', weight: 3 },
  { id: 'r2', criterionType: 'REQUIRED', weight: 2 },
  { id: 'd1', criterionType: 'DESIRABLE', weight: 1 },
];
const ev = (criterionId, result, evidence = 'trecho do currículo') => ({ criterionId, result, evidence });

test('score = pesos MET / pesos conclusivos × 100, sem INSUFFICIENT_EVIDENCE no denominador', () => {
  const s = computeScore(criteria, [ev('r1', 'MET'), ev('r2', 'NOT_MET'), ev('d1', 'INSUFFICIENT_EVIDENCE')]);
  assert.equal(s, 60); // 3 / (3 + 2)
});

test('score é null sem nenhuma avaliação conclusiva', () => {
  assert.equal(computeScore(criteria, [ev('r1', 'INSUFFICIENT_EVIDENCE')]), null);
  assert.equal(computeScore(criteria, []), null);
});

test('score arredonda para 2 casas', () => {
  const c = [
    { id: 'a', criterionType: 'DESIRABLE', weight: 1 },
    { id: 'b', criterionType: 'DESIRABLE', weight: 2 },
  ];
  assert.equal(computeScore(c, [ev('a', 'MET'), ev('b', 'NOT_MET')]), 33.33);
});

test('ELIGIBLE quando todos os obrigatórios são MET', () => {
  assert.equal(classify(criteria, [ev('r1', 'MET'), ev('r2', 'MET'), ev('d1', 'NOT_MET')]), 'ELIGIBLE');
});

test('NOT_ELIGIBLE quando um obrigatório é NOT_MET e nenhum está pendente', () => {
  assert.equal(classify(criteria, [ev('r1', 'MET'), ev('r2', 'NOT_MET')]), 'NOT_ELIGIBLE');
});

test('REVIEW_REQUIRED tem prioridade sobre NOT_ELIGIBLE quando falta evidência em obrigatório', () => {
  assert.equal(classify(criteria, [ev('r1', 'NOT_MET'), ev('r2', 'INSUFFICIENT_EVIDENCE')]), 'REVIEW_REQUIRED');
});

test('critério obrigatório ausente na resposta vira INSUFFICIENT_EVIDENCE → REVIEW_REQUIRED', () => {
  const out = evaluateScreening(criteria, { evaluations: [ev('r1', 'MET')] });
  assert.equal(out.classification, 'REVIEW_REQUIRED');
  assert.equal(out.evaluations.find((e) => e.criterionId === 'r2').result, 'INSUFFICIENT_EVIDENCE');
});

test('IDs desconhecidos e duplicados são ignorados', () => {
  const out = normalizeEvaluations(criteria, [ev('xx', 'MET'), ev('r1', 'NOT_MET'), ev('r1', 'MET')]);
  assert.equal(out.length, 3);
  assert.equal(out.find((e) => e.criterionId === 'r1').result, 'NOT_MET');
  assert.ok(!out.some((e) => e.criterionId === 'xx'));
});

test('MET sem evidência é rebaixado para INSUFFICIENT_EVIDENCE', () => {
  const out = normalizeEvaluations(criteria, [{ criterionId: 'r1', result: 'MET', evidence: '   ' }]);
  assert.equal(out[0].result, 'INSUFFICIENT_EVIDENCE');
});

test('resultado inválido (ex.: "PARTIAL") vira INSUFFICIENT_EVIDENCE', () => {
  const out = normalizeEvaluations(criteria, [{ criterionId: 'r1', result: 'PARTIAL', evidence: 'x' }]);
  assert.equal(out[0].result, 'INSUFFICIENT_EVIDENCE');
});

test('resposta vazia ou malformada nunca gera NOT_ELIGIBLE', () => {
  for (const output of [null, {}, { evaluations: 'x' }, { evaluations: [null, 1, 'a'] }]) {
    assert.equal(evaluateScreening(criteria, output).classification, 'REVIEW_REQUIRED');
  }
});

test('confiança é limitada a 0..1 e justificativa é preservada', () => {
  const [r1] = normalizeEvaluations(criteria, [
    { criterionId: 'r1', result: 'MET', evidence: 'React 3 anos', rationale: 'Experiência citada', confidence: 1.7 },
  ]);
  assert.equal(r1.confidence, 1);
  assert.equal(r1.rationale, 'Experiência citada');
});
