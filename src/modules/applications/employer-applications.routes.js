import { Router } from 'express';
import { z } from 'zod';
import { allowedTransitions } from '../../domain/jobs.js';
import { conflict, forbidden, notFound } from '../../shared/errors/app-error.js';
import { validate } from '../../shared/middlewares/validate.js';
import { pseudonym } from '../../shared/utils/crypto.js';
import { decodeCursor, page } from '../../shared/utils/pagination.js';
import { getOwnedJob } from '../jobs/jobs.mappers.js';
import { signedResumeUrl } from '../resumes/resumes.service.js';
import { runScreening } from '../screening/screening.service.js';

const uuid = z.string().uuid();
const CLASSIFICATIONS = ['ELIGIBLE', 'NOT_ELIGIBLE', 'REVIEW_REQUIRED'];
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

/**
 * Dados identificáveis só são lidos do banco quando a fase é IDENTIFIED:
 * o JOIN com o perfil do candidato é condicionado à fase (anonimato por construção).
 */
const SELECT = `
  SELECT a.id, a.job_id, a.status, a.selection_phase, a.screening_status, a.ai_classification,
         a.classification_override, a.override_reason, a.overridden_at, a.compatibility_score, a.ai_summary,
         a.screening_started_at, a.screening_completed_at, a.applied_at, a.updated_at,
         r.extraction_status, r.sanitized_text, r.storage_key,
         cp.full_name, cp.phone, cp.professional_area, cp.skills_json, cp.career_objectives, cp.career_stage,
         u.email
    FROM applications a
    JOIN resumes r ON r.id = a.resume_id
    LEFT JOIN candidate_profiles cp ON cp.id = a.candidate_profile_id AND a.selection_phase = 'IDENTIFIED'
    LEFT JOIN users u ON u.id = cp.user_id`;

function mapSummary(r) {
  const base = {
    id: r.id,
    pseudonimo: pseudonym(r.id),
    fase: r.selection_phase,
    status: r.status,
    statusTriagem: r.screening_status,
    classificacaoIa: r.ai_classification,
    classificacao: r.classification_override ?? r.ai_classification,
    classificacaoContestada: r.classification_override !== null,
    score: r.compatibility_score === null ? null : Number(r.compatibility_score),
    candidatadaEm: r.applied_at,
    transicoesPermitidas: allowedTransitions(r.status),
  };
  if (r.selection_phase === 'IDENTIFIED' && r.full_name) {
    base.candidato = {
      nomeCompleto: r.full_name,
      email: r.email,
      telefone: r.phone,
      areaProfissional: r.professional_area,
      competencias: json(r.skills_json) ?? [],
      objetivos: r.career_objectives,
      momentoCarreira: r.career_stage,
    };
  }
  return base;
}

export function employerApplicationRoutes(ctx, { aiLimiter }) {
  const { db, config } = ctx;
  const router = Router({ mergeParams: true });
  const params = validate({ params: z.object({ vagaId: uuid, candidaturaId: uuid }) });

  async function ownedApplication(req) {
    const job = await getOwnedJob(db, req.valid.params.vagaId, req.auth.employerProfileId);
    const [[row]] = await db.query(`${SELECT} WHERE a.id = ? AND a.job_id = ?`, [req.valid.params.candidaturaId, job.id]);
    if (!row) throw notFound('Candidatura não encontrada.');
    return { job, row };
  }

  async function detail(applicationId) {
    const [[row]] = await db.query(`${SELECT} WHERE a.id = ?`, [applicationId]);
    const [evals] = await db.query(
      `SELECT jc.id AS criterion_id, jc.name, jc.criterion_type, jc.weight, e.result, e.evidence_text, e.rationale,
              e.confidence, e.uncertainty_note
         FROM job_criteria jc
         LEFT JOIN application_criterion_evaluations e ON e.criterion_id = jc.id AND e.application_id = ?
        WHERE jc.job_id = ? ORDER BY jc.sort_order`,
      [applicationId, row.job_id],
    );
    return {
      ...mapSummary(row),
      justificativaContestacao: row.override_reason,
      contestadaEm: row.overridden_at,
      resumoIa: row.ai_summary,
      triagemIniciadaEm: row.screening_started_at,
      triagemConcluidaEm: row.screening_completed_at,
      statusExtracao: row.extraction_status,
      extratoSanitizado: row.sanitized_text,
      avaliacoes: evals.map((e) => ({
        criterioId: e.criterion_id,
        nome: e.name,
        tipo: e.criterion_type,
        peso: Number(e.weight),
        resultado: e.result ?? null,
        evidencia: e.evidence_text ?? null,
        justificativa: e.rationale ?? null,
        confianca: e.confidence === null || e.confidence === undefined ? null : Number(e.confidence),
        notaIncerteza: e.uncertainty_note ?? null,
      })),
    };
  }

  router.get(
    '/',
    validate({
      params: z.object({ vagaId: uuid }),
      query: z.object({
        classificacao: z.enum(CLASSIFICATIONS).optional(),
        fase: z.enum(['BLIND', 'IDENTIFIED']).optional(),
        status: z.enum(['IN_REVIEW', 'ADVANCED', 'NOT_SELECTED']).optional(),
        cursor: z.string().optional(),
        limite: z.coerce.number().int().min(1).max(100).default(50),
      }),
    }),
    async (req, res) => {
      const job = await getOwnedJob(db, req.valid.params.vagaId, req.auth.employerProfileId);
      const q = req.valid.query;
      const offset = decodeCursor(q.cursor);
      const where = ['a.job_id = ?'];
      const values = [job.id];
      if (q.classificacao) {
        where.push('COALESCE(a.classification_override, a.ai_classification) = ?');
        values.push(q.classificacao);
      }
      if (q.fase) {
        where.push('a.selection_phase = ?');
        values.push(q.fase);
      }
      if (q.status) {
        where.push('a.status = ?');
        values.push(q.status);
      }
      const [rows] = await db.query(
        `${SELECT} WHERE ${where.join(' AND ')}
          ORDER BY a.compatibility_score IS NULL, a.compatibility_score DESC, a.applied_at, a.id
          LIMIT ? OFFSET ?`,
        [...values, q.limite + 1, offset],
      );
      res.json(page(rows, offset, q.limite, mapSummary));
    },
  );

  router.get('/:candidaturaId', params, async (req, res) => {
    const { row } = await ownedApplication(req);
    res.json(await detail(row.id));
  });

  router.get('/:candidaturaId/curriculo/url', params, async (req, res) => {
    const { row } = await ownedApplication(req);
    if (row.selection_phase !== 'IDENTIFIED') {
      throw forbidden('O currículo original só fica disponível na segunda fase.');
    }
    res.json(signedResumeUrl(config, row.storage_key));
  });

  router.post('/:candidaturaId/triagem', params, aiLimiter, async (req, res) => {
    const { job, row } = await ownedApplication(req);
    await runScreening(ctx, { job, applicationId: row.id });
    res.json(await detail(row.id));
  });

  router.patch(
    '/:candidaturaId/classificacao',
    params,
    validate({
      body: z
        .object({
          classificacao: z.enum(CLASSIFICATIONS).nullable(),
          justificativa: z.string().trim().min(10, 'Explique a contestação (mínimo 10 caracteres).').max(2000).optional(),
        })
        .strict()
        .refine((b) => b.classificacao === null || Boolean(b.justificativa), {
          message: 'A justificativa é obrigatória.',
          path: ['justificativa'],
        }),
    }),
    async (req, res) => {
      const { row } = await ownedApplication(req);
      const { classificacao, justificativa } = req.valid.body;
      if (classificacao === null) {
        await db.query(
          `UPDATE applications SET classification_override = NULL, override_reason = NULL,
                  overridden_by_user_id = NULL, overridden_at = NULL WHERE id = ?`,
          [row.id],
        );
      } else {
        await db.query(
          `UPDATE applications SET classification_override = ?, override_reason = ?,
                  overridden_by_user_id = ?, overridden_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
          [classificacao, justificativa, req.auth.userId, row.id],
        );
      }
      res.json(await detail(row.id));
    },
  );

  async function advance(row) {
    const [result] = await db.query(
      "UPDATE applications SET status = 'ADVANCED', selection_phase = 'IDENTIFIED' WHERE id = ? AND status = 'IN_REVIEW'",
      [row.id],
    );
    if (result.affectedRows === 0) {
      throw conflict('INVALID_TRANSITION', 'Somente candidaturas em análise podem avançar.', {
        transicoesPermitidas: allowedTransitions(row.status),
      });
    }
  }

  router.post('/:candidaturaId/avancar', params, async (req, res) => {
    const { row } = await ownedApplication(req);
    await advance(row);
    res.json(await detail(row.id));
  });

  router.patch(
    '/:candidaturaId/status',
    params,
    validate({ body: z.object({ status: z.enum(['ADVANCED', 'NOT_SELECTED']) }).strict() }),
    async (req, res) => {
      const { row } = await ownedApplication(req);
      const target = req.valid.body.status;
      if (!allowedTransitions(row.status).includes(target)) {
        throw conflict('INVALID_TRANSITION', 'Transição de status não permitida.', {
          transicoesPermitidas: allowedTransitions(row.status),
        });
      }
      if (target === 'ADVANCED') {
        await advance(row);
      } else {
        // Não selecionar mantém a fase atual (BLIND na 1ª fase, IDENTIFIED depois).
        await db.query("UPDATE applications SET status = 'NOT_SELECTED' WHERE id = ?", [row.id]);
      }
      res.json(await detail(row.id));
    },
  );

  return router;
}
