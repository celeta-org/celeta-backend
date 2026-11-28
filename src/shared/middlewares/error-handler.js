import { ZodError } from 'zod';
import { AppError } from '../errors/app-error.js';

export function notFoundHandler(req, res) {
  res.status(404).json({ code: 'NOT_FOUND', message: 'Rota não encontrada.' });
}

/**
 * Converte qualquer erro no formato { code, message, details? }.
 * Nunca registra corpo da requisição, cookies ou texto de currículo.
 */
export function errorHandler(logger = console) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    if (err instanceof AppError) {
      const body = { code: err.code, message: err.message };
      if (err.details !== undefined) body.details = err.details;
      return res.status(err.status).json(body);
    }
    if (err instanceof ZodError) {
      return res.status(422).json({
        code: 'VALIDATION_ERROR',
        message: 'Dados inválidos.',
        details: err.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message })),
      });
    }
    if (err?.name === 'MulterError') {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(422).json({ code: 'FILE_TOO_LARGE', message: 'O arquivo excede o tamanho máximo permitido.' });
      }
      return res.status(400).json({ code: 'BAD_UPLOAD', message: 'Upload inválido.' });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'JSON malformado.' });
    }
    logger.error?.(`[erro] ${req.method} ${req.baseUrl}${req.route?.path ?? ''}: ${err?.code ?? ''} ${err?.message ?? err}`);
    return res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Erro inesperado.' });
  };
}
