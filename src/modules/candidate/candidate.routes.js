import { Router } from 'express';
import { z } from 'zod';
import { conflict, notFound, validationError } from '../../shared/errors/app-error.js';
import { validate } from '../../shared/middlewares/validate.js';
import { newId } from '../../shared/utils/crypto.js';
import { decodeCursor, page } from '../../shared/utils/pagination.js';
import { searchPublishedJobs } from '../discovery/job-search.js';
import { mapPublicJob } from '../jobs/jobs.mappers.js';
import { candidateProfileRoutes } from '../profiles/profiles.routes.js';
import { createResume, mapResume, pdfUpload, signedResumeUrl } from '../resumes/resumes.service.js';

const uuid = z.string().uuid();
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

function mapCandidateApplication(r) {
  const timeline = [{ status: 'IN_REVIEW', em: r.applied_at }];
  if (r.status !== 'IN_REVIEW') timeline.push({ status: r.status, em: r.updated_at });
  // A classificação da IA nunca é exibida ao candidato.
  return {
    id: r.id,
    vaga: { id: r.job_id, slug: r.job_slug, titulo: r.job_title, status: r.job_status, empresa: { nome: r.company_name } },
    curriculo: { id: r.resume_id, titulo: r.resume_title },
    status: r.status,
    candidatadaEm: r.applied_at,
    atualizadaEm: r.updated_at,
    linhaDoTempo: timeline,
  };
}

const APPLICATION_SELECT = `
  SELECT a.id, a.job_id, a.resume_id, a.status, a.applied_at, a.updated_at,
         j.slug AS job_slug, j.title AS job_title, j.status AS job_status, ep.company_name,
         r.title AS resume_title
    FROM applications a
    JOIN jobs j ON j.id = a.job_id
    JOIN employer_profiles ep ON ep.id = j.employer_profile_id
    JOIN resumes r ON r.id = a.resume_id`;

export function candidateRoutes(ctx, { uploadLimiter }) {
  const { db, config } = ctx;
  const router = Router();
  const upload = pdfUpload(config.files.maxBytes);
  const me = (req) => req.auth.candidateProfileId;

  router.use('/perfil', candidateProfileRoutes(ctx));

  // ---- Currículos ----
  router.get('/curriculos', async (req, res) => {
    const [rows] = await db.query(
      'SELECT * FROM resumes WHERE candidate_profile_id = ? AND archived_at IS NULL ORDER BY created_at DESC',
      [me(req)],
    );
    res.json({ items: rows.map(mapResume), nextCursor: null });
  });

  router.post('/curriculos', uploadLimiter, upload, async (req, res) => {
    const titulo = z.string().trim().min(1).max(100).optional().parse(req.body?.titulo);
    const row = await createResume(ctx, {
      candidateProfileId: me(req),
      title: titulo ?? 'Meu currículo',
      file: req.file,
    });
    res.status(201).json(mapResume(row));
  });

  const resumeParam = validate({ params: z.object({ curriculoId: uuid }) });

  async function ownResume(req) {
    const [[row]] = await db.query('SELECT * FROM resumes WHERE id = ? AND candidate_profile_id = ?', [
      req.valid.params.curriculoId,
      me(req),
    ]);
    if (!row) throw notFound('Currículo não encontrado.');
    return row;
  }

  router.delete('/curriculos/:curriculoId', resumeParam, async (req, res) => {
    const row = await ownResume(req);
    if (!row.archived_at) {
      await db.query('UPDATE resumes SET archived_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [row.id]);
    }
    res.status(204).end();
  });

  router.get('/curriculos/:curriculoId/url', resumeParam, async (req, res) => {
    const row = await ownResume(req);
    res.json(signedResumeUrl(config, row.storage_key));
  });

  // ---- Mural ----
  router.get(
    '/mural',
    validate({
      query: z.object({ cursor: z.string().optional(), limite: z.coerce.number().int().min(1).max(50).default(20) }),
    }),
    async (req, res) => {
      const [[p]] = await db.query('SELECT * FROM candidate_profiles WHERE id = ?', [me(req)]);
      const skills = json(p.skills_json) ?? [];
      const terms = [p.professional_area, ...skills].filter(Boolean);
      const perfilIncompleto = !(p.professional_area && skills.length && p.career_objectives && p.career_stage);
      const lower = (s) => String(s ?? '').toLowerCase();

      const search = (text) => searchPublishedJobs(db, {
        text,
        cursor: req.valid.query.cursor,
        limit: req.valid.query.limite,
        map: (r) => {
          const haystack = lower(`${r.title} ${r.description} ${r.professional_area ?? ''}`);
          const motivos = [];
          if (p.professional_area && lower(r.professional_area) === lower(p.professional_area)) {
            motivos.push(`Mesma área: ${r.professional_area}`);
          }
          const found = skills.filter((s) => haystack.includes(lower(s)));
          if (found.length) motivos.push(`Competências citadas: ${found.slice(0, 5).join(', ')}`);
          return { ...mapPublicJob(r), motivos };
        },
      });
      let result = await search(terms.join(' '));
      // Sem correspondência com o perfil: mostra as vagas mais recentes em vez de um mural vazio.
      if (result.items.length === 0 && terms.length && !req.valid.query.cursor) result = await search('');
      res.json({ ...result, perfilIncompleto });
    },
  );

  // ---- Candidaturas ----
  router.get(
    '/candidaturas',
    validate({
      query: z.object({ cursor: z.string().optional(), limite: z.coerce.number().int().min(1).max(50).default(20) }),
    }),
    async (req, res) => {
      const { cursor, limite } = req.valid.query;
      const offset = decodeCursor(cursor);
      const [rows] = await db.query(
        `${APPLICATION_SELECT} WHERE a.candidate_profile_id = ? ORDER BY a.applied_at DESC, a.id LIMIT ? OFFSET ?`,
        [me(req), limite + 1, offset],
      );
      res.json(page(rows, offset, limite, mapCandidateApplication));
    },
  );

  router.get('/candidaturas/:candidaturaId', validate({ params: z.object({ candidaturaId: uuid }) }), async (req, res) => {
    const [[row]] = await db.query(`${APPLICATION_SELECT} WHERE a.id = ? AND a.candidate_profile_id = ?`, [
      req.valid.params.candidaturaId,
      me(req),
    ]);
    if (!row) throw notFound('Candidatura não encontrada.');
    res.json(mapCandidateApplication(row));
  });

  const applySchema = z
    .object({
      vagaId: uuid,
      curriculoId: uuid.optional(),
      titulo: z.string().trim().min(1).max(100).optional(),
    })
    .strict();

  /**
   * Candidatura com currículo cadastrado (JSON: vagaId + curriculoId) ou com
   * versão específica (multipart: vagaId + arquivo).
   */
  router.post('/candidaturas', uploadLimiter, upload, async (req, res) => {
    const b = applySchema.parse(req.body ?? {});
    if (Boolean(b.curriculoId) === Boolean(req.file)) {
      throw validationError('Informe curriculoId ou envie um arquivo, não ambos.');
    }

    const [[job]] = await db.query('SELECT id, title, status FROM jobs WHERE id = ?', [b.vagaId]);
    if (!job) throw notFound('Vaga não encontrada.');
    if (job.status !== 'PUBLISHED') throw conflict('JOB_NOT_OPEN', 'Esta vaga não está recebendo candidaturas.');

    const [[dup]] = await db.query('SELECT id FROM applications WHERE job_id = ? AND candidate_profile_id = ?', [
      job.id,
      me(req),
    ]);
    if (dup) throw conflict('ALREADY_APPLIED', 'Você já se candidatou a esta vaga.');

    let resumeId = b.curriculoId;
    if (resumeId) {
      const [[r]] = await db.query(
        'SELECT id FROM resumes WHERE id = ? AND candidate_profile_id = ? AND archived_at IS NULL',
        [resumeId, me(req)],
      );
      if (!r) throw notFound('Currículo não encontrado.');
    } else {
      const r = await createResume(ctx, {
        candidateProfileId: me(req),
        title: b.titulo ?? `Currículo para ${job.title}`.slice(0, 100),
        file: req.file,
      });
      resumeId = r.id;
    }

    const id = newId();
    try {
      await db.query(
        'INSERT INTO applications (id, job_id, candidate_profile_id, resume_id) VALUES (?, ?, ?, ?)',
        [id, job.id, me(req), resumeId],
      );
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') throw conflict('ALREADY_APPLIED', 'Você já se candidatou a esta vaga.');
      throw err;
    }
    const [[row]] = await db.query(`${APPLICATION_SELECT} WHERE a.id = ?`, [id]);
    res.status(201).json(mapCandidateApplication(row));
  });

  return router;
}
