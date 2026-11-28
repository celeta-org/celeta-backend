import { forbidden, unauthorized } from '../errors/app-error.js';
import { hashToken } from '../utils/crypto.js';

/**
 * Carrega a sessão a partir do cookie. Não bloqueia: rotas protegidas usam requireAuth.
 * A sessão é válida se não foi revogada, não expirou e a conta está ativa.
 */
export function loadSession({ db, cookieName }) {
  return async (req, res, next) => {
    const token = req.cookies?.[cookieName];
    if (!token) return next();
    const [rows] = await db.query(
      `SELECT s.id AS session_id, u.id AS user_id, u.email, u.role,
              cp.id AS candidate_profile_id, ep.id AS employer_profile_id
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN candidate_profiles cp ON cp.user_id = u.id
         LEFT JOIN employer_profiles ep ON ep.user_id = u.id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL
          AND s.expires_at > CURRENT_TIMESTAMP(3) AND u.is_active = TRUE`,
      [hashToken(token)],
    );
    if (rows.length) {
      const r = rows[0];
      req.auth = {
        sessionId: r.session_id,
        userId: r.user_id,
        email: r.email,
        role: r.role,
        candidateProfileId: r.candidate_profile_id,
        employerProfileId: r.employer_profile_id,
      };
      db.query('UPDATE auth_sessions SET last_used_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [r.session_id]).catch(() => {});
    }
    next();
  };
}

export function requireAuth(req, res, next) {
  if (!req.auth) return next(unauthorized());
  next();
}

export function requireRole(role) {
  return (req, res, next) => {
    if (!req.auth) return next(unauthorized());
    if (req.auth.role !== role) return next(forbidden('Esta área não pertence ao seu perfil.'));
    if (role === 'CANDIDATE' && !req.auth.candidateProfileId) return next(forbidden());
    if (role === 'EMPLOYER' && !req.auth.employerProfileId) return next(forbidden());
    next();
  };
}

/**
 * Proteção CSRF complementar ao SameSite=Lax: requisições que alteram estado
 * precisam do cabeçalho X-Requested-With (formulários HTML não conseguem enviá-lo).
 */
export function requireCsrfHeader(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.get('x-requested-with')) {
    return next(forbidden('Cabeçalho X-Requested-With obrigatório.'));
  }
  next();
}
