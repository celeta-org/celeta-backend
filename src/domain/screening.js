/**
 * Regras da triagem (seção 5.6 da spec). Funções puras, sem I/O.
 *
 * Resultados por critério: MET | NOT_MET | INSUFFICIENT_EVIDENCE (não existe "parcial").
 * Classificação: REVIEW_REQUIRED | NOT_ELIGIBLE | ELIGIBLE — calculada aqui, nunca pela IA.
 */

export const RESULTS = Object.freeze(['MET', 'NOT_MET', 'INSUFFICIENT_EVIDENCE']);

const clampConfidence = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);
const text = (v, max = 4000) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/**
 * Normaliza a resposta da IA contra os critérios confirmados da vaga:
 * - ignora IDs que não pertencem à vaga e duplicatas;
 * - critério ausente vira INSUFFICIENT_EVIDENCE;
 * - MET sem evidência textual é rebaixado para INSUFFICIENT_EVIDENCE.
 */
export function normalizeEvaluations(criteria, aiEvaluations = []) {
  const byId = new Map();
  for (const ev of Array.isArray(aiEvaluations) ? aiEvaluations : []) {
    if (!ev || typeof ev.criterionId !== 'string' || byId.has(ev.criterionId)) continue;
    byId.set(ev.criterionId, ev);
  }
  return criteria.map((c) => {
    const ev = byId.get(c.id);
    let result = ev && RESULTS.includes(ev.result) ? ev.result : 'INSUFFICIENT_EVIDENCE';
    const evidence = ev ? text(ev.evidence) : null;
    if (result === 'MET' && !evidence) result = 'INSUFFICIENT_EVIDENCE';
    return {
      criterionId: c.id,
      result,
      evidence,
      rationale: ev ? text(ev.rationale) : null,
      confidence: ev ? clampConfidence(ev.confidence) : null,
      uncertaintyNote: ev ? text(ev.uncertaintyNote, 1000) : (ev === undefined ? 'Critério não avaliado pela IA.' : null),
    };
  });
}

/**
 * score = Σ peso(MET) / Σ peso(MET + NOT_MET) × 100, arredondado a 2 casas.
 * INSUFFICIENT_EVIDENCE fica fora do denominador; sem avaliação conclusiva → null.
 */
export function computeScore(criteria, evaluations) {
  const weight = new Map(criteria.map((c) => [c.id, Number(c.weight)]));
  let met = 0;
  let conclusive = 0;
  for (const ev of evaluations) {
    const w = weight.get(ev.criterionId);
    if (w === undefined) continue;
    if (ev.result === 'MET') {
      met += w;
      conclusive += w;
    } else if (ev.result === 'NOT_MET') {
      conclusive += w;
    }
  }
  if (conclusive === 0) return null;
  return Math.round((met / conclusive) * 10000) / 100;
}

/**
 * - REVIEW_REQUIRED: algum obrigatório sem evidência suficiente (ou falha, tratada fora).
 * - NOT_ELIGIBLE: algum obrigatório NOT_MET e nenhum obrigatório pendente.
 * - ELIGIBLE: todos os obrigatórios MET.
 */
export function classify(criteria, evaluations) {
  const resultOf = new Map(evaluations.map((e) => [e.criterionId, e.result]));
  const required = criteria.filter((c) => c.criterionType === 'REQUIRED');
  const results = required.map((c) => resultOf.get(c.id) ?? 'INSUFFICIENT_EVIDENCE');
  if (results.includes('INSUFFICIENT_EVIDENCE')) return 'REVIEW_REQUIRED';
  if (results.includes('NOT_MET')) return 'NOT_ELIGIBLE';
  return 'ELIGIBLE';
}

/** Resultado completo a partir da resposta já validada da IA. */
export function evaluateScreening(criteria, aiOutput) {
  const evaluations = normalizeEvaluations(criteria, aiOutput?.evaluations);
  return {
    evaluations,
    score: computeScore(criteria, evaluations),
    classification: classify(criteria, evaluations),
    summary: text(aiOutput?.summary, 2000),
  };
}
