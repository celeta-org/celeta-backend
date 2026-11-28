import { Router } from 'express';
import { notFound } from '../../shared/errors/app-error.js';
import { verifyFileToken } from '../../shared/utils/crypto.js';

/**
 * Entrega o PDF por URL assinada de curta duração (gerada pelas rotas .../url,
 * que já aplicaram a autorização). O token só carrega a storage key e a expiração.
 */
export function fileRoutes({ config, storage }) {
  const router = Router();

  router.get('/:token', async (req, res) => {
    const data = verifyFileToken(req.params.token, config.files.urlSecret);
    if (!data) throw notFound('Link expirado ou inválido.');
    let buffer;
    try {
      buffer = await storage.read(data.storageKey);
    } catch {
      throw notFound('Arquivo não encontrado.');
    }
    res.set({
      'content-type': 'application/pdf',
      'content-disposition': 'inline; filename="curriculo.pdf"',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    });
    res.send(buffer);
  });

  return router;
}
