import multer from 'multer';
import { isPdfBuffer } from '../../domain/jobs.js';
import { sanitizeResumeText } from '../../domain/sanitize.js';
import { validationError } from '../../shared/errors/app-error.js';
import { newId, signFileToken } from '../../shared/utils/crypto.js';

/** Upload em memória com limite de tamanho; a validação real do PDF é feita depois. */
export function pdfUpload(maxBytes) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 10 },
  }).single('arquivo');
}

export function mapResume(r) {
  return {
    id: r.id,
    titulo: r.title,
    tamanhoBytes: r.file_size_bytes,
    statusExtracao: r.extraction_status,
    arquivadoEm: r.archived_at,
    criadoEm: r.created_at,
  };
}

/**
 * Valida o PDF (extensão, MIME e assinatura), grava em disco privado,
 * extrai o texto e gera o texto sanitizado. Falha de extração não impede o
 * cadastro: fica FAILED e a triagem vai para revisão humana.
 */
export async function createResume(ctx, { candidateProfileId, title, file }) {
  const { db, storage, extractText, logger } = ctx;
  if (!file) throw validationError('Envie o currículo em PDF no campo "arquivo".');
  const nameOk = /\.pdf$/i.test(file.originalname ?? '');
  const mimeOk = file.mimetype === 'application/pdf';
  if (!nameOk || !mimeOk || !isPdfBuffer(file.buffer)) {
    throw validationError('O currículo precisa ser um arquivo PDF válido.');
  }

  const [[profile]] = await db.query('SELECT full_name FROM candidate_profiles WHERE id = ?', [candidateProfileId]);
  const storageKey = await storage.save(file.buffer);

  let extracted = null;
  let sanitized = null;
  let status = 'FAILED';
  try {
    extracted = await extractText(file.buffer);
    if (extracted) {
      sanitized = sanitizeResumeText(extracted, { fullName: profile?.full_name });
      status = 'COMPLETED';
    }
  } catch {
    logger.warn?.('[curriculo] falha na extração de texto');
  }

  const id = newId();
  await db.query(
    `INSERT INTO resumes (id, candidate_profile_id, title, storage_key, file_size_bytes, extracted_text,
                          sanitized_text, extraction_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, candidateProfileId, title, storageKey, file.size, extracted, sanitized, status],
  );
  const [[row]] = await db.query('SELECT * FROM resumes WHERE id = ?', [id]);
  return row;
}

/** URL assinada de curta duração para o PDF; nunca uma URL permanente. */
export function signedResumeUrl(config, storageKey) {
  const expiresAt = Date.now() + config.files.urlTtlSeconds * 1000;
  const token = signFileToken({ storageKey, expiresAt }, config.files.urlSecret);
  return { url: `/api/v1/arquivos/${token}`, expiraEm: new Date(expiresAt).toISOString() };
}
