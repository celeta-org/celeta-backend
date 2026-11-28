import { notFound } from '../../shared/errors/app-error.js';

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

export function mapCriterion(r) {
  return {
    id: r.id,
    nome: r.name,
    detalhes: r.details,
    tipo: r.criterion_type,
    peso: Number(r.weight),
    origem: r.origin,
    ordem: r.sort_order,
  };
}

/** Visão do contratante dono da vaga. */
export function mapEmployerJob(r, criteria) {
  const out = {
    id: r.id,
    slug: r.slug,
    titulo: r.title,
    descricao: r.description,
    areaProfissional: r.professional_area,
    senioridade: r.seniority,
    modalidade: r.work_mode,
    localizacao: r.location,
    requisitos: json(r.requirements_json),
    status: r.status,
    criteriosConfirmadosEm: r.criteria_confirmed_at,
    publicadaEm: r.published_at,
    encerradaEm: r.closed_at,
    criadaEm: r.created_at,
    atualizadaEm: r.updated_at,
  };
  if (r.total_candidaturas !== undefined) out.totalCandidaturas = Number(r.total_candidaturas);
  if (criteria) out.criterios = criteria.map(mapCriterion);
  return out;
}

/** Visão pública: nunca inclui critérios internos nem dados de candidatos. */
export function mapPublicJob(r) {
  return {
    id: r.id,
    slug: r.slug,
    titulo: r.title,
    descricao: r.description,
    areaProfissional: r.professional_area,
    senioridade: r.seniority,
    modalidade: r.work_mode,
    localizacao: r.location,
    requisitos: json(r.requirements_json),
    status: r.status,
    empresa: { nome: r.company_name },
    publicadaEm: r.published_at,
    encerradaEm: r.closed_at,
  };
}

export async function loadCriteria(db, jobId) {
  const [rows] = await db.query('SELECT * FROM job_criteria WHERE job_id = ? ORDER BY sort_order, created_at', [jobId]);
  return rows;
}

/** Busca a vaga garantindo que pertence ao contratante; 404 caso contrário (não revela existência). */
export async function getOwnedJob(db, jobId, employerProfileId, { forUpdate = false } = {}) {
  const [[row]] = await db.query(
    `SELECT * FROM jobs WHERE id = ? AND employer_profile_id = ?${forUpdate ? ' FOR UPDATE' : ''}`,
    [jobId, employerProfileId],
  );
  if (!row) throw notFound('Vaga não encontrada.');
  return row;
}
