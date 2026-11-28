/**
 * Valida partes da requisição com Zod e guarda o resultado em req.valid.
 * Erros de validação viram 422 no error handler.
 */
export function validate({ body, query, params } = {}) {
  return (req, res, next) => {
    req.valid = req.valid ?? {};
    if (params) req.valid.params = params.parse(req.params);
    if (query) req.valid.query = query.parse(req.query);
    if (body) req.valid.body = body.parse(req.body ?? {});
    next();
  };
}
