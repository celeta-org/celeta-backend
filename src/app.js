import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { employerApplicationRoutes } from './modules/applications/employer-applications.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { candidateRoutes } from './modules/candidate/candidate.routes.js';
import { publicJobRoutes } from './modules/discovery/public-jobs.routes.js';
import { fileRoutes } from './modules/files/files.routes.js';
import { employerJobRoutes } from './modules/jobs/employer-jobs.routes.js';
import { employerProfileRoutes } from './modules/profiles/profiles.routes.js';
import { loadSession, requireCsrfHeader, requireRole } from './shared/middlewares/auth.js';
import { errorHandler, notFoundHandler } from './shared/middlewares/error-handler.js';

/**
 * Monta a aplicação Express. Dependências são injetadas para facilitar testes:
 *   ctx = { config, db, ai (ou null), storage, extractText, logger }
 */
export function createApp(ctx) {
  const { config, db } = ctx;
  ctx.logger = ctx.logger ?? console;
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  const limiter = (limit) =>
    config.rateLimit.enabled
      ? rateLimit({ windowMs: 15 * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false,
          handler: (req, res) => res.status(429).json({ code: 'RATE_LIMITED', message: 'Muitas requisições. Tente mais tarde.' }) })
      : (req, res, next) => next();
  const limiters = {
    authLimiter: limiter(config.rateLimit.auth),
    uploadLimiter: limiter(config.rateLimit.upload),
    aiLimiter: limiter(config.rateLimit.ai),
  };

  app.get('/health', (req, res) => res.json({ status: 'ok' }));

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('x-robots-tag', 'noindex');
    next();
  });
  api.use(requireCsrfHeader);
  api.use(loadSession({ db, cookieName: config.session.cookieName }));

  api.use('/auth', authRoutes(ctx, limiters));
  api.use('/vagas', publicJobRoutes(ctx, limiters));
  api.use('/arquivos', fileRoutes(ctx));
  api.use('/candidato', requireRole('CANDIDATE'), candidateRoutes(ctx, limiters));

  const employer = express.Router();
  employer.use('/perfil', employerProfileRoutes(ctx));
  employer.use('/vagas/:vagaId/candidaturas', employerApplicationRoutes(ctx, limiters));
  employer.use('/vagas', employerJobRoutes(ctx, limiters));
  api.use('/contratante', requireRole('EMPLOYER'), employer);

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler(ctx.logger));
  return app;
}
