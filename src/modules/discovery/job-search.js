import { decodeCursor, page } from '../../shared/utils/pagination.js';
import { mapPublicJob } from '../jobs/jobs.mappers.js';

/**
 * Busca de vagas publicadas: FULLTEXT (título + descrição) + filtros estruturados.
 * Sem texto, ordena pelas mais recentes.
 */
export async function searchPublishedJobs(db, { text, filters = {}, cursor, limit, map = mapPublicJob }) {
  const offset = decodeCursor(cursor);
  const where = ["j.status = 'PUBLISHED'"];
  const params = [];
  const term = (text ?? '').trim();

  if (filters.seniority) {
    where.push('j.seniority = ?');
    params.push(filters.seniority);
  }
  if (filters.workMode) {
    where.push('j.work_mode = ?');
    params.push(filters.workMode);
  }
  if (filters.location) {
    where.push('j.location LIKE ?');
    params.push(`%${filters.location}%`);
  }
  if (filters.professionalArea) {
    where.push('j.professional_area LIKE ?');
    params.push(`%${filters.professionalArea}%`);
  }

  let select = 'j.*, ep.company_name';
  let order = 'j.published_at DESC, j.id';
  const selectParams = [];
  if (term) {
    select += ', MATCH(j.title, j.description) AGAINST (? IN NATURAL LANGUAGE MODE) AS relevance';
    selectParams.push(term);
    where.push('MATCH(j.title, j.description) AGAINST (? IN NATURAL LANGUAGE MODE)');
    params.push(term);
    order = 'relevance DESC, j.published_at DESC, j.id';
  }

  const [rows] = await db.query(
    `SELECT ${select} FROM jobs j JOIN employer_profiles ep ON ep.id = j.employer_profile_id
      WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...selectParams, ...params, limit + 1, offset],
  );
  return page(rows, offset, limit, map);
}
