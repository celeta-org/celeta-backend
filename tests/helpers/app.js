import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { migrate } from '../../src/database/migrate.js';
import { createPool } from '../../src/database/pool.js';
import { extractPdfText } from '../../src/integrations/files/pdf-text.js';
import { createFileStorage } from '../../src/integrations/files/storage.js';
import { makePdf, RESUME_LINES } from './pdf.js';

export const HAS_DB = Boolean(process.env.DATABASE_URL);
export const skipReason = HAS_DB ? false : 'DATABASE_URL não definida (testes de integração rodam no CI com MySQL)';

const silent = { info() {}, warn() {}, error() {} };

/** IA falsa e determinística. Registra as chamadas para inspeção. */
export function fakeAi(overrides = {}) {
  const calls = { suggestCriteria: [], interpretSearch: [], screen: [] };
  const ai = {
    calls,
    async suggestCriteria(input) {
      calls.suggestCriteria.push(input);
      return {
        requirements: { skills: ['React'], requirements: ['Experiência com frontend'] },
        criteria: [
          { name: 'React', details: 'Experiência prática com React', criterionType: 'REQUIRED', weight: 3 },
          { name: 'Testes', details: null, criterionType: 'DESIRABLE', weight: 1 },
        ],
      };
    },
    async interpretSearch(input) {
      calls.interpretSearch.push(input);
      return { keywords: ['frontend', 'react'], filters: { workMode: 'REMOTE' } };
    },
    // MET quando o nome do critério aparece no texto (com a palavra como evidência).
    async screen(input) {
      calls.screen.push(input);
      return {
        summary: 'Resumo da análise.',
        evaluations: input.criteria.map((c) => {
          const hit = input.resumeText.toLowerCase().includes(c.name.toLowerCase());
          return {
            criterionId: c.id,
            result: hit ? 'MET' : 'NOT_MET',
            evidence: hit ? c.name : null,
            rationale: hit ? `Cita ${c.name}.` : `Não cita ${c.name}.`,
            confidence: 0.8,
          };
        }),
      };
    },
    ...overrides,
  };
  return ai;
}

let pool;
let migrated = false;

export async function setup({ ai = fakeAi() } = {}) {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    FILE_URL_SECRET: 'segredo-de-teste-com-mais-de-32-caracteres',
    RATE_LIMIT_ENABLED: 'false',
    UPLOAD_DIR: await mkdtemp(path.join(os.tmpdir(), 'celeta-resumes-')),
  });
  if (!migrated) {
    await migrate(config.databaseUrl, { log: () => {} });
    migrated = true;
  }
  pool = pool ?? createPool(config.databaseUrl);
  await resetDb(pool);
  const ctx = {
    config,
    db: pool,
    ai,
    storage: createFileStorage({ dir: config.files.dir }),
    extractText: extractPdfText,
    logger: silent,
  };
  return { app: createApp(ctx), db: pool, ai, config, ctx };
}

export async function teardown() {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}

export async function resetDb(db) {
  for (const t of [
    'application_criterion_evaluations',
    'applications',
    'resumes',
    'job_criteria',
    'jobs',
    'auth_sessions',
    'candidate_profiles',
    'employer_profiles',
    'users',
  ]) {
    await db.query(`DELETE FROM ${t}`);
  }
}

/** Cliente com cookies persistentes e o cabeçalho CSRF em toda requisição. */
export function client(app) {
  const agent = request.agent(app);
  const wrap = (method) => (url) => agent[method](url).set('X-Requested-With', 'XMLHttpRequest');
  return { get: wrap('get'), post: wrap('post'), put: wrap('put'), patch: wrap('patch'), delete: wrap('delete'), agent };
}

let seq = 0;
const uniq = () => `${Date.now()}${(seq += 1)}`;

export async function newCandidate(app, nomeCompleto = 'Joana Pereira Lima') {
  const c = client(app);
  const res = await c.post('/api/v1/auth/cadastro').send({
    papel: 'CANDIDATE',
    email: `cand${uniq()}@teste.com`,
    senha: 'senha-segura-123',
    aceiteTermos: true,
    nomeCompleto,
  });
  if (res.status !== 201) throw new Error(`cadastro candidato falhou: ${res.status} ${JSON.stringify(res.body)}`);
  return Object.assign(c, { body: res.body });
}

export async function newEmployer(app) {
  const c = client(app);
  const res = await c.post('/api/v1/auth/cadastro').send({
    papel: 'EMPLOYER',
    email: `emp${uniq()}@teste.com`,
    senha: 'senha-segura-123',
    aceiteTermos: true,
    nomeContato: 'Carlos Recrutador',
    nomeEmpresa: 'Empresa Exemplo',
  });
  if (res.status !== 201) throw new Error(`cadastro contratante falhou: ${res.status} ${JSON.stringify(res.body)}`);
  return Object.assign(c, { body: res.body });
}

const DEFAULT_CRITERIA = [
  { nome: 'React', detalhes: 'Experiência prática', tipo: 'REQUIRED', peso: 3, origem: 'AI_SUGGESTED' },
  { nome: 'TypeScript', tipo: 'REQUIRED', peso: 2, origem: 'AI_EDITED' },
  { nome: 'Kubernetes', tipo: 'DESIRABLE', peso: 1, origem: 'EMPLOYER' },
];

/** Cria, confirma critérios e publica uma vaga. */
export async function publishedJob(employer, overrides = {}, criterios = DEFAULT_CRITERIA) {
  const created = await employer.post('/api/v1/contratante/vagas').send({
    titulo: 'Desenvolvedora Frontend React',
    descricao: 'Vaga para desenvolver interfaces com React e TypeScript em equipe remota.',
    areaProfissional: 'Tecnologia',
    senioridade: 'MID',
    modalidade: 'REMOTE',
    localizacao: 'São Paulo, SP',
    ...overrides,
  });
  if (created.status !== 201) throw new Error(`criar vaga: ${created.status} ${JSON.stringify(created.body)}`);
  const id = created.body.id;
  const crit = await employer.put(`/api/v1/contratante/vagas/${id}/criterios`).send({ criterios, confirmar: true });
  if (crit.status !== 200) throw new Error(`critérios: ${crit.status} ${JSON.stringify(crit.body)}`);
  const pub = await employer.post(`/api/v1/contratante/vagas/${id}/publicar`);
  if (pub.status !== 200) throw new Error(`publicar: ${pub.status} ${JSON.stringify(pub.body)}`);
  return pub.body;
}

export function resumePdf(lines = RESUME_LINES) {
  return makePdf(lines);
}

export async function uploadResume(candidate, { titulo = 'Currículo geral', buffer = resumePdf() } = {}) {
  const res = await candidate
    .post('/api/v1/candidato/curriculos')
    .field('titulo', titulo)
    .attach('arquivo', buffer, { filename: 'cv.pdf', contentType: 'application/pdf' });
  if (res.status !== 201) throw new Error(`upload: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

export async function apply(candidate, jobId, resumeId) {
  return candidate.post('/api/v1/candidato/candidaturas').send({ vagaId: jobId, curriculoId: resumeId });
}
