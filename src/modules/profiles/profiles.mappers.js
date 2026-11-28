/** Mapeamento colunas (inglês, snake_case) → JSON da API (português, camelCase). */

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

export function mapCandidateProfile(r) {
  const competencias = json(r.skills_json) ?? [];
  return {
    id: r.id,
    nomeCompleto: r.full_name,
    telefone: r.phone,
    areaProfissional: r.professional_area,
    competencias,
    objetivos: r.career_objectives,
    momentoCarreira: r.career_stage,
    perfilCompleto: Boolean(r.professional_area && competencias.length && r.career_objectives && r.career_stage),
    atualizadoEm: r.updated_at,
  };
}

export function mapEmployerProfile(r) {
  return {
    id: r.id,
    nomeContato: r.contact_name,
    nomeEmpresa: r.company_name,
    cnpj: r.cnpj,
    descricao: r.description,
    atualizadoEm: r.updated_at,
  };
}

export async function loadProfile(db, user) {
  if (user.role === 'CANDIDATE') {
    const [[row]] = await db.query('SELECT * FROM candidate_profiles WHERE user_id = ?', [user.id]);
    return row ? mapCandidateProfile(row) : null;
  }
  const [[row]] = await db.query('SELECT * FROM employer_profiles WHERE user_id = ?', [user.id]);
  return row ? mapEmployerProfile(row) : null;
}
