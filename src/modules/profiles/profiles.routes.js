import { Router } from 'express';
import { z } from 'zod';
import { conflict } from '../../shared/errors/app-error.js';
import { validate } from '../../shared/middlewares/validate.js';
import { mapCandidateProfile, mapEmployerProfile } from './profiles.mappers.js';

const optText = (max) => z.string().trim().max(max).nullable().optional();

const candidatoPatch = z
  .object({
    nomeCompleto: z.string().trim().min(2).max(150).optional(),
    telefone: optText(30),
    areaProfissional: optText(120),
    competencias: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
    objetivos: optText(5000),
    momentoCarreira: z.enum(['STUDENT', 'ENTRY_LEVEL', 'EXPERIENCED', 'CAREER_CHANGE']).nullable().optional(),
  })
  .strict();

const contratantePatch = z
  .object({
    nomeContato: z.string().trim().min(2).max(150).optional(),
    nomeEmpresa: z.string().trim().min(2).max(150).optional(),
    cnpj: z
      .string()
      .transform((v) => v.replace(/\D/g, ''))
      .pipe(z.string().length(14, 'CNPJ deve ter 14 dígitos.'))
      .nullable()
      .optional(),
    descricao: optText(5000),
  })
  .strict();

/** Monta SET dinâmico só com os campos enviados. */
function buildUpdate(body, columns) {
  const sets = [];
  const values = [];
  for (const [field, column] of Object.entries(columns)) {
    if (body[field] === undefined) continue;
    sets.push(`${column} = ?`);
    values.push(field === 'competencias' ? JSON.stringify(body[field]) : body[field]);
  }
  return { sets, values };
}

export function candidateProfileRoutes({ db }) {
  const router = Router();

  router.get('/', async (req, res) => {
    const [[row]] = await db.query('SELECT * FROM candidate_profiles WHERE id = ?', [req.auth.candidateProfileId]);
    res.json(mapCandidateProfile(row));
  });

  router.patch('/', validate({ body: candidatoPatch }), async (req, res) => {
    const { sets, values } = buildUpdate(req.valid.body, {
      nomeCompleto: 'full_name',
      telefone: 'phone',
      areaProfissional: 'professional_area',
      competencias: 'skills_json',
      objetivos: 'career_objectives',
      momentoCarreira: 'career_stage',
    });
    if (sets.length) {
      await db.query(`UPDATE candidate_profiles SET ${sets.join(', ')} WHERE id = ?`, [
        ...values,
        req.auth.candidateProfileId,
      ]);
    }
    const [[row]] = await db.query('SELECT * FROM candidate_profiles WHERE id = ?', [req.auth.candidateProfileId]);
    res.json(mapCandidateProfile(row));
  });

  return router;
}

export function employerProfileRoutes({ db }) {
  const router = Router();

  router.get('/', async (req, res) => {
    const [[row]] = await db.query('SELECT * FROM employer_profiles WHERE id = ?', [req.auth.employerProfileId]);
    res.json(mapEmployerProfile(row));
  });

  router.patch('/', validate({ body: contratantePatch }), async (req, res) => {
    const { sets, values } = buildUpdate(req.valid.body, {
      nomeContato: 'contact_name',
      nomeEmpresa: 'company_name',
      cnpj: 'cnpj',
      descricao: 'description',
    });
    try {
      if (sets.length) {
        await db.query(`UPDATE employer_profiles SET ${sets.join(', ')} WHERE id = ?`, [
          ...values,
          req.auth.employerProfileId,
        ]);
      }
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') throw conflict('CNPJ_IN_USE', 'Este CNPJ já está cadastrado.');
      throw err;
    }
    const [[row]] = await db.query('SELECT * FROM employer_profiles WHERE id = ?', [req.auth.employerProfileId]);
    res.json(mapEmployerProfile(row));
  });

  return router;
}
