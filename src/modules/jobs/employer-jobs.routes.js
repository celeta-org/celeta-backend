import { Router } from 'express';
import { z } from 'zod';
import { withTransaction } from '../../database/pool.js';
import { slugify } from '../../domain/jobs.js';
import { aiUnavailable, conflict, validationError } from '../../shared/errors/app-error.js';
import { validate } from '../../shared/middlewares/validate.js';
import { newId } from '../../shared/utils/crypto.js';
import { decodeCursor, page } from '../../shared/utils/pagination.js';
import { getOwnedJob, loadCriteria, mapEmployerJob } from './jobs.mappers.js';

const uuid = z.string().uuid();
const optText = (max) => z.string().trim().max(max).nullable().optional();

const requisitosSchema = z
  .object({
    competencias: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
    requisitos: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  })
  .nullable();

const jobFields = {
  titulo: z.string().trim().min(3).max(150),
  descricao: z.string().trim().min(20).max(20000),
  areaProfissional: optText(120),
  senioridade: z.enum(['INTERN', 'JUNIOR', 'MID', 'SENIOR', 'LEAD']).nullable().optional(),
  modalidade: z.enum(['ONSITE', 'HYBRID', 'REMOTE']).nullable().optional(),
  localizacao: optText(120),
  requisitos: requisitosSchema.optional(),
};

const createJobSchema = z.object(jobFields).strict();
const patchJobSchema = z.object(jobFields).partial().strict();

const criteriaSchema = z
  .object({
    criterios: z
      .array(
        z.object({
          id: uuid.optional(),
          nome: z.string().trim().min(1).max(150),
          detalhes: optText(2000),
          tipo: z.enum(['REQUIRED', 'DESIRABLE']),
          peso: z.number().gt(0).lte(10).default(1),
          origem: z.enum(['AI_SUGGESTED', 'AI_EDITED', 'EMPLOYER']).default('EMPLOYER'),
        }),
      )
      .max(30),
    confirmar: z.boolean().default(false),
  })
  .strict();

const listQuery = z.object({
  status: z.enum(['DRAFT', 'PUBLISHED', 'CLOSED']).optional(),
  cursor: z.string().optional(),
  limite: z.coerce.number().int().min(1).max(50).default(20),
});

const COLUMNS = {
  titulo: 'title',
  descricao: 'description',
  areaProfissional: 'professional_area',
  senioridade: 'seniority',
  modalidade: 'work_mode',
  localizacao: 'location',
  requisitos: 'requirements_json',
};

const toDb = (field, value) => (field === 'requisitos' && value != null ? JSON.stringify(value) : value);

export function employerJobRoutes(ctx, { aiLimiter }) {
  const { db, ai } = ctx;
  const router = Router();
  const vagaParam = validate({ params: z.object({ vagaId: uuid }) });

  async function respond(res, jobId, status = 200) {
    const [[row]] = await db.query('SELECT * FROM jobs WHERE id = ?', [jobId]);
    res.status(status).json(mapEmployerJob(row, await loadCriteria(db, jobId)));
  }

  router.get('/', validate({ query: listQuery }), async (req, res) => {
    const { status, cursor, limite } = req.valid.query;
    const offset = decodeCursor(cursor);
    const params = [req.auth.employerProfileId];
    let where = 'j.employer_profile_id = ?';
    if (status) {
      where += ' AND j.status = ?';
      params.push(status);
    }
    const [rows] = await db.query(
      `SELECT j.*, (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id) AS total_candidaturas
         FROM jobs j WHERE ${where}
        ORDER BY j.created_at DESC, j.id LIMIT ? OFFSET ?`,
      [...params, limite + 1, offset],
    );
    res.json(page(rows, offset, limite, (r) => mapEmployerJob(r)));
  });

  router.post('/', validate({ body: createJobSchema }), async (req, res) => {
    const b = req.valid.body;
    const id = newId();
    await db.query(
      `INSERT INTO jobs (id, employer_profile_id, slug, title, description, professional_area, seniority,
                         work_mode, location, requirements_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        req.auth.employerProfileId,
        slugify(b.titulo),
        b.titulo,
        b.descricao,
        b.areaProfissional ?? null,
        b.senioridade ?? null,
        b.modalidade ?? null,
        b.localizacao ?? null,
        b.requisitos ? JSON.stringify(b.requisitos) : null,
      ],
    );
    await respond(res, id, 201);
  });

  router.get('/:vagaId', vagaParam, async (req, res) => {
    const job = await getOwnedJob(db, req.valid.params.vagaId, req.auth.employerProfileId);
    await respond(res, job.id);
  });

  router.patch('/:vagaId', vagaParam, validate({ body: patchJobSchema }), async (req, res) => {
    const job = await getOwnedJob(db, req.valid.params.vagaId, req.auth.employerProfileId);
    if (job.status === 'CLOSED') throw conflict('JOB_CLOSED', 'Vagas encerradas não podem ser editadas.');
    const sets = [];
    const values = [];
    for (const [field, column] of Object.entries(COLUMNS)) {
      if (req.valid.body[field] === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(toDb(field, req.valid.body[field]));
    }
    if (sets.length) await db.query(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?`, [...values, job.id]);
    await respond(res, job.id);
  });

  router.post('/:vagaId/criterios/sugestoes', vagaParam, aiLimiter, async (req, res) => {
    const job = await getOwnedJob(db, req.valid.params.vagaId, req.auth.employerProfileId);
    if (!ai) throw aiUnavailable('IA não configurada. Preencha os critérios manualmente.');
    const s = await ai.suggestCriteria({ title: job.title, description: job.description });
    res.json({
      requisitos: { competencias: s.requirements.skills, requisitos: s.requirements.requirements },
      criterios: s.criteria.map((c) => ({
        nome: c.name,
        detalhes: c.details ?? null,
        tipo: c.criterionType,
        peso: c.weight,
        origem: 'AI_SUGGESTED',
      })),
    });
  });

  /**
   * Substitui a lista de critérios. Toda alteração invalida a confirmação e
   * marca as triagens da vaga para reprocessamento. Em vaga publicada a nova
   * lista precisa ser confirmada na mesma requisição (confirmar: true).
   */
  router.put('/:vagaId/criterios', vagaParam, validate({ body: criteriaSchema }), async (req, res) => {
    const { criterios, confirmar } = req.valid.body;
    const jobId = req.valid.params.vagaId;
    await withTransaction(db, async (conn) => {
      const job = await getOwnedJob(conn, jobId, req.auth.employerProfileId, { forUpdate: true });
      if (job.status === 'CLOSED') throw conflict('JOB_CLOSED', 'Vagas encerradas não podem ser editadas.');
      if (job.status === 'PUBLISHED' && !confirmar) {
        throw conflict(
          'CONFIRMATION_REQUIRED',
          'Vaga publicada: envie confirmar=true para salvar e reconfirmar os critérios.',
        );
      }
      if (confirmar && criterios.length === 0) {
        throw validationError('É preciso ao menos um critério para confirmar.');
      }

      const [existing] = await conn.query('SELECT id FROM job_criteria WHERE job_id = ?', [jobId]);
      const existingIds = new Set(existing.map((r) => r.id));
      const keepIds = new Set();
      for (const c of criterios) {
        if (c.id && !existingIds.has(c.id)) throw validationError('Critério não pertence a esta vaga.', { id: c.id });
        if (c.id) keepIds.add(c.id);
      }

      // Resultados antigos deixam de valer: avaliações saem e as triagens voltam a PENDING.
      await conn.query('DELETE FROM application_criterion_evaluations WHERE job_id = ?', [jobId]);
      await conn.query(
        `UPDATE applications SET screening_status = 'PENDING', ai_classification = NULL, compatibility_score = NULL,
                ai_summary = NULL, screening_started_at = NULL, screening_completed_at = NULL
          WHERE job_id = ?`,
        [jobId],
      );
      const toDelete = [...existingIds].filter((id) => !keepIds.has(id));
      if (toDelete.length) await conn.query('DELETE FROM job_criteria WHERE id IN (?)', [toDelete]);

      for (const [i, c] of criterios.entries()) {
        if (c.id) {
          await conn.query(
            `UPDATE job_criteria SET name = ?, details = ?, criterion_type = ?, weight = ?, origin = ?, sort_order = ?
              WHERE id = ? AND job_id = ?`,
            [c.nome, c.detalhes ?? null, c.tipo, c.peso, c.origem, i, c.id, jobId],
          );
        } else {
          await conn.query(
            `INSERT INTO job_criteria (id, job_id, name, details, criterion_type, weight, origin, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [newId(), jobId, c.nome, c.detalhes ?? null, c.tipo, c.peso, c.origem, i],
          );
        }
      }

      if (confirmar) {
        await conn.query(
          'UPDATE jobs SET criteria_confirmed_at = CURRENT_TIMESTAMP(3), criteria_confirmed_by_user_id = ? WHERE id = ?',
          [req.auth.userId, jobId],
        );
      } else {
        await conn.query(
          'UPDATE jobs SET criteria_confirmed_at = NULL, criteria_confirmed_by_user_id = NULL WHERE id = ?',
          [jobId],
        );
      }
    });
    await respond(res, jobId);
  });

  router.post('/:vagaId/criterios/confirmar', vagaParam, async (req, res) => {
    const job = await getOwnedJob(db, req.valid.params.vagaId, req.auth.employerProfileId);
    if (job.status === 'CLOSED') throw conflict('JOB_CLOSED', 'Vagas encerradas não podem ser editadas.');
    const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM job_criteria WHERE job_id = ?', [job.id]);
    if (Number(total) === 0) throw conflict('NO_CRITERIA', 'Cadastre ao menos um critério antes de confirmar.');
    await db.query(
      'UPDATE jobs SET criteria_confirmed_at = CURRENT_TIMESTAMP(3), criteria_confirmed_by_user_id = ? WHERE id = ?',
      [req.auth.userId, job.id],
    );
    await respond(res, job.id);
  });

  router.post('/:vagaId/publicar', vagaParam, async (req, res) => {
    const job = await getOwnedJob(db, req.valid.params.vagaId, req.auth.employerProfileId);
    if (job.status !== 'DRAFT') throw conflict('INVALID_STATE', 'Somente rascunhos podem ser publicados.');
    const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM job_criteria WHERE job_id = ?', [job.id]);
    if (Number(total) === 0 || !job.criteria_confirmed_at) {
      throw conflict('CRITERIA_NOT_CONFIRMED', 'Revise e confirme os critérios antes de publicar.');
    }
    await db.query(
      "UPDATE jobs SET status = 'PUBLISHED', published_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND status = 'DRAFT'",
      [job.id],
    );
    await respond(res, job.id);
  });

  router.post('/:vagaId/encerrar', vagaParam, async (req, res) => {
    const job = await getOwnedJob(db, req.valid.params.vagaId, req.auth.employerProfileId);
    if (job.status !== 'PUBLISHED') throw conflict('INVALID_STATE', 'Somente vagas publicadas podem ser encerradas.');
    await db.query(
      "UPDATE jobs SET status = 'CLOSED', closed_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND status = 'PUBLISHED'",
      [job.id],
    );
    await respond(res, job.id);
  });

  return router;
}
