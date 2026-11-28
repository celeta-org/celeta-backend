import { Router } from 'express';
import { z } from 'zod';
import { AppError, notFound } from '../../shared/errors/app-error.js';
import { validate } from '../../shared/middlewares/validate.js';
import { mapPublicJob } from '../jobs/jobs.mappers.js';
import { searchPublishedJobs } from './job-search.js';

const filtersQuery = {
  senioridade: z.enum(['INTERN', 'JUNIOR', 'MID', 'SENIOR', 'LEAD']).optional(),
  modalidade: z.enum(['ONSITE', 'HYBRID', 'REMOTE']).optional(),
  localizacao: z.string().trim().max(120).optional(),
  area: z.string().trim().max(120).optional(),
  cursor: z.string().optional(),
  limite: z.coerce.number().int().min(1).max(50).default(20),
};

const toFilters = (q) => ({
  seniority: q.senioridade,
  workMode: q.modalidade,
  location: q.localizacao,
  professionalArea: q.area,
});

export function publicJobRoutes(ctx, { aiLimiter }) {
  const { db, ai } = ctx;
  const router = Router();

  router.get('/', validate({ query: z.object({ ...filtersQuery, q: z.string().trim().max(200).optional() }) }), async (req, res) => {
    const q = req.valid.query;
    res.json(await searchPublishedJobs(db, { text: q.q, filters: toFilters(q), cursor: q.cursor, limit: q.limite }));
  });

  /**
   * Busca em linguagem natural. Com IA: interpreta a consulta (palavras-chave e filtros).
   * Sem IA ou em falha: busca textual simples e avisa a limitação.
   */
  router.get(
    '/busca',
    aiLimiter,
    validate({ query: z.object({ ...filtersQuery, q: z.string().trim().min(2).max(200) }) }),
    async (req, res) => {
      const q = req.valid.query;
      const explicit = toFilters(q);
      let interpretation = null;
      let aviso = null;

      if (ai) {
        try {
          interpretation = await ai.interpretSearch({ query: q.q });
        } catch (err) {
          if (!(err instanceof AppError)) throw err;
          aviso = 'A busca inteligente está indisponível; mostrando resultados da busca textual.';
        }
      } else {
        aviso = 'A busca inteligente não está configurada; mostrando resultados da busca textual.';
      }

      const inferred = interpretation?.filters ?? {};
      const filters = {
        seniority: explicit.seniority ?? inferred.seniority ?? undefined,
        workMode: explicit.workMode ?? inferred.workMode ?? undefined,
        location: explicit.location ?? inferred.location ?? undefined,
        professionalArea: explicit.professionalArea ?? inferred.professionalArea ?? undefined,
      };
      const text = interpretation ? [q.q, ...interpretation.keywords].join(' ') : q.q;
      let result = await searchPublishedJobs(db, { text, filters, cursor: q.cursor, limit: q.limite });

      // Filtros inferidos não devem zerar a busca: se zerou, refaz só com os explícitos.
      if (interpretation && result.items.length === 0 && !q.cursor) {
        result = await searchPublishedJobs(db, { text, filters: explicit, cursor: q.cursor, limit: q.limite });
      }

      res.json({
        ...result,
        modo: interpretation ? 'SEMANTICA' : 'TEXTUAL',
        interpretacao: interpretation
          ? {
              palavrasChave: interpretation.keywords,
              filtros: {
                senioridade: inferred.seniority ?? null,
                modalidade: inferred.workMode ?? null,
                localizacao: inferred.location ?? null,
                area: inferred.professionalArea ?? null,
              },
            }
          : null,
        aviso,
      });
    },
  );

  router.get('/:slug', validate({ params: z.object({ slug: z.string().min(1).max(180) }) }), async (req, res) => {
    const [[row]] = await db.query(
      `SELECT j.*, ep.company_name FROM jobs j JOIN employer_profiles ep ON ep.id = j.employer_profile_id
        WHERE j.slug = ? AND j.status IN ('PUBLISHED', 'CLOSED')`,
      [req.valid.params.slug],
    );
    if (!row) throw notFound('Vaga não encontrada.');
    res.json(mapPublicJob(row));
  });

  return router;
}
