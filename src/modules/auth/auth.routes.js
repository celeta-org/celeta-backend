import { Router } from 'express';
import argon2 from 'argon2';
import { z } from 'zod';
import { withTransaction } from '../../database/pool.js';
import { conflict, unauthorized } from '../../shared/errors/app-error.js';
import { requireAuth } from '../../shared/middlewares/auth.js';
import { validate } from '../../shared/middlewares/validate.js';
import { hashToken, newId, newSessionToken } from '../../shared/utils/crypto.js';
import { loadProfile } from '../profiles/profiles.mappers.js';

const email = z.string().trim().toLowerCase().email().max(255);
const senha = z.string().min(8, 'A senha deve ter pelo menos 8 caracteres.').max(200);
const aceite = z.literal(true, { errorMap: () => ({ message: 'É preciso aceitar os termos e a política de privacidade.' }) });

const cadastroSchema = z.discriminatedUnion('papel', [
  z.object({
    papel: z.literal('CANDIDATE'),
    email,
    senha,
    aceiteTermos: aceite,
    nomeCompleto: z.string().trim().min(2).max(150),
  }),
  z.object({
    papel: z.literal('EMPLOYER'),
    email,
    senha,
    aceiteTermos: aceite,
    nomeContato: z.string().trim().min(2).max(150),
    nomeEmpresa: z.string().trim().min(2).max(150),
  }),
]);

const loginSchema = z.object({ email, senha: z.string().min(1).max(200) });

export function authRoutes(ctx, { authLimiter }) {
  const { db, config } = ctx;
  const router = Router();

  async function startSession(res, userId) {
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + config.session.ttlMs);
    await db.query('INSERT INTO auth_sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)', [
      newId(),
      userId,
      hashToken(token),
      expiresAt,
    ]);
    res.cookie(config.session.cookieName, token, {
      httpOnly: true,
      secure: config.session.secure,
      sameSite: 'lax',
      path: '/',
      expires: expiresAt,
    });
  }

  async function sessionPayload(userId) {
    const [[user]] = await db.query('SELECT id, email, role FROM users WHERE id = ?', [userId]);
    const perfil = await loadProfile(db, user);
    return { usuario: { id: user.id, email: user.email, papel: user.role }, perfil };
  }

  router.post('/cadastro', authLimiter, validate({ body: cadastroSchema }), async (req, res) => {
    const b = req.valid.body;
    const userId = newId();
    const passwordHash = await argon2.hash(b.senha, { type: argon2.argon2id });
    try {
      await withTransaction(db, async (conn) => {
        await conn.query('INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)', [
          userId,
          b.email,
          passwordHash,
          b.papel,
        ]);
        if (b.papel === 'CANDIDATE') {
          await conn.query('INSERT INTO candidate_profiles (id, user_id, full_name) VALUES (?, ?, ?)', [
            newId(),
            userId,
            b.nomeCompleto,
          ]);
        } else {
          await conn.query(
            'INSERT INTO employer_profiles (id, user_id, contact_name, company_name) VALUES (?, ?, ?, ?)',
            [newId(), userId, b.nomeContato, b.nomeEmpresa],
          );
        }
      });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') throw conflict('EMAIL_IN_USE', 'Este e-mail já está cadastrado.');
      throw err;
    }
    await startSession(res, userId);
    res.status(201).json(await sessionPayload(userId));
  });

  router.post('/login', authLimiter, validate({ body: loginSchema }), async (req, res) => {
    const { email: e, senha: s } = req.valid.body;
    const [[user]] = await db.query('SELECT id, password_hash, is_active FROM users WHERE email = ?', [e]);
    const ok = user && user.is_active && (await argon2.verify(user.password_hash, s));
    if (!ok) throw unauthorized('E-mail ou senha inválidos.');
    await startSession(res, user.id);
    res.json(await sessionPayload(user.id));
  });

  router.post('/logout', requireAuth, async (req, res) => {
    await db.query('UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [req.auth.sessionId]);
    res.clearCookie(config.session.cookieName, { path: '/' });
    res.status(204).end();
  });

  router.get('/sessao', requireAuth, async (req, res) => {
    res.json(await sessionPayload(req.auth.userId));
  });

  return router;
}
