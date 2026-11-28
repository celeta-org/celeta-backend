/**
 * Erro de negócio com código estável, mensagem em português e status HTTP.
 * Formato de resposta: { code, message, details? }.
 */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) => new AppError(400, 'BAD_REQUEST', message, details);
export const validationError = (message, details) => new AppError(422, 'VALIDATION_ERROR', message, details);
export const unauthorized = (message = 'Sessão inválida ou expirada.') => new AppError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = 'Acesso não permitido.') => new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = 'Recurso não encontrado.') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (code, message, details) => new AppError(409, code, message, details);
export const aiUnavailable = (message = 'A IA está indisponível no momento.') => new AppError(503, 'AI_UNAVAILABLE', message);
export const aiRateLimited = (message = 'Limite de uso da IA atingido. Tente mais tarde.') => new AppError(429, 'AI_RATE_LIMITED', message);
