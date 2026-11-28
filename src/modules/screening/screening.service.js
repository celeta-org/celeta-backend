import { withTransaction } from '../../database/pool.js';
import { evaluateScreening } from '../../domain/screening.js';
import { conflict } from '../../shared/errors/app-error.js';
import { newId } from '../../shared/utils/crypto.js';

/**
 * Executa (ou reexecuta) a triagem de uma candidatura.
 * - Envia à IA apenas o texto sanitizado e os critérios confirmados.
 * - Score e classificação são calculados pelo backend.
 * - Falha, timeout, resposta inválida, IA ausente ou currículo sem texto
 *   resultam em REVIEW_REQUIRED (nunca reprovação automática).
 * - A IA nunca altera status nem fase da candidatura.
 */
export async function runScreening(ctx, { job, applicationId }) {
  const { db, ai, logger } = ctx;
  if (!job.criteria_confirmed_at) {
    throw conflict('CRITERIA_NOT_CONFIRMED', 'Confirme os critérios da vaga antes de executar a triagem.');
  }

  const [criteriaRows] = await db.query(
    'SELECT id, name, details, criterion_type, weight FROM job_criteria WHERE job_id = ? ORDER BY sort_order',
    [job.id],
  );
  const criteria = criteriaRows.map((c) => ({
    id: c.id,
    name: c.name,
    details: c.details,
    criterionType: c.criterion_type,
    weight: Number(c.weight),
  }));

  const [[app]] = await db.query(
    `SELECT a.id, r.sanitized_text, r.extraction_status
       FROM applications a JOIN resumes r ON r.id = a.resume_id
      WHERE a.id = ? AND a.job_id = ?`,
    [applicationId, job.id],
  );

  await db.query(
    `UPDATE applications SET screening_status = 'PROCESSING', screening_started_at = CURRENT_TIMESTAMP(3),
            screening_completed_at = NULL WHERE id = ?`,
    [applicationId],
  );

  const fail = async (summary) => {
    await withTransaction(db, async (conn) => {
      await conn.query('DELETE FROM application_criterion_evaluations WHERE application_id = ?', [applicationId]);
      await conn.query(
        `UPDATE applications SET screening_status = 'FAILED', ai_classification = 'REVIEW_REQUIRED',
                compatibility_score = NULL, ai_summary = ?, screening_completed_at = CURRENT_TIMESTAMP(3)
          WHERE id = ?`,
        [summary, applicationId],
      );
    });
  };

  if (!app?.sanitized_text || app.extraction_status !== 'COMPLETED') {
    await fail('Não foi possível ler o texto do currículo. Revisão humana necessária.');
    return;
  }
  if (!ai) {
    await fail('IA não configurada. Revisão humana necessária.');
    return;
  }

  let output;
  try {
    output = await ai.screen({ resumeText: app.sanitized_text, criteria });
  } catch {
    logger.warn?.('[triagem] falha na chamada à IA');
    await fail('A análise automática falhou. Revisão humana necessária.');
    return;
  }

  const result = evaluateScreening(criteria, output);
  await withTransaction(db, async (conn) => {
    await conn.query('DELETE FROM application_criterion_evaluations WHERE application_id = ?', [applicationId]);
    for (const ev of result.evaluations) {
      await conn.query(
        `INSERT INTO application_criterion_evaluations
           (id, application_id, job_id, criterion_id, result, evidence_text, rationale, confidence, uncertainty_note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId(), applicationId, job.id, ev.criterionId, ev.result, ev.evidence, ev.rationale, ev.confidence, ev.uncertaintyNote],
      );
    }
    await conn.query(
      `UPDATE applications SET screening_status = 'COMPLETED', ai_classification = ?, compatibility_score = ?,
              ai_summary = ?, screening_completed_at = CURRENT_TIMESTAMP(3)
        WHERE id = ?`,
      [result.classification, result.score, result.summary, applicationId],
    );
  });
}
