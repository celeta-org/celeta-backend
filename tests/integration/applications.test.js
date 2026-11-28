import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  apply, newCandidate, newEmployer, publishedJob, resumePdf, setup, skipReason, teardown, uploadResume,
} from '../helpers/app.js';

describe('currículos e candidaturas', { skip: skipReason }, () => {
  let app;
  let db;
  before(async () => ({ app, db } = await setup()));
  after(teardown);

  test('upload de PDF extrai texto e gera texto sanitizado (sem expor a storage key)', async () => {
    const c = await newCandidate(app);
    const r = await uploadResume(c);
    assert.equal(r.statusExtracao, 'COMPLETED');
    assert.equal(r.storageKey, undefined);
    const [[row]] = await db.query('SELECT extracted_text, sanitized_text, storage_key FROM resumes WHERE id = ?', [r.id]);
    assert.match(row.extracted_text, /joana\.pereira@exemplo\.com/);
    assert.match(row.sanitized_text, /React e TypeScript/);
    for (const leaked of ['Joana', 'Pereira', 'joana.pereira@exemplo.com', '98765-4321', 'linkedin.com']) {
      assert.ok(!row.sanitized_text.includes(leaked), `vazou ${leaked}`);
    }
    assert.match(row.storage_key, /^[0-9a-f-]{36}\.pdf$/);
  });

  test('arquivo que não é PDF → 422', async () => {
    const c = await newCandidate(app);
    const res = await c
      .post('/api/v1/candidato/curriculos')
      .attach('arquivo', Buffer.from('MZ não é pdf'), { filename: 'cv.pdf', contentType: 'application/pdf' });
    assert.equal(res.status, 422);
  });

  test('arquivo acima do limite → 422 FILE_TOO_LARGE', async () => {
    const c = await newCandidate(app);
    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5 * 1024 * 1024)]);
    const res = await c
      .post('/api/v1/candidato/curriculos')
      .attach('arquivo', big, { filename: 'cv.pdf', contentType: 'application/pdf' });
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'FILE_TOO_LARGE');
  });

  test('candidatura com currículo cadastrado; duplicada → 409', async () => {
    const e = await newEmployer(app);
    const job = await publishedJob(e);
    const c = await newCandidate(app);
    const r = await uploadResume(c);
    const first = await apply(c, job.id, r.id);
    assert.equal(first.status, 201);
    assert.equal(first.body.status, 'IN_REVIEW');
    assert.equal(first.body.vaga.titulo, job.titulo);
    assert.equal(first.body.classificacao, undefined);
    const dup = await apply(c, job.id, r.id);
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'ALREADY_APPLIED');
  });

  test('candidatura com versão específica (multipart)', async () => {
    const e = await newEmployer(app);
    const job = await publishedJob(e);
    const c = await newCandidate(app);
    const res = await c
      .post('/api/v1/candidato/candidaturas')
      .field('vagaId', job.id)
      .attach('arquivo', resumePdf(), { filename: 'cv-especifico.pdf', contentType: 'application/pdf' });
    assert.equal(res.status, 201);
    assert.match(res.body.curriculo.titulo, /Currículo para/);
  });

  test('não usa currículo de outro candidato nem currículo arquivado (404)', async () => {
    const e = await newEmployer(app);
    const job = await publishedJob(e);
    const owner = await newCandidate(app);
    const other = await newCandidate(app);
    const r = await uploadResume(owner);
    assert.equal((await apply(other, job.id, r.id)).status, 404);

    assert.equal((await owner.delete(`/api/v1/candidato/curriculos/${r.id}`)).status, 204);
    assert.equal((await apply(owner, job.id, r.id)).status, 404);
    const list = await owner.get('/api/v1/candidato/curriculos');
    assert.equal(list.body.items.length, 0);
    const [[row]] = await db.query('SELECT archived_at FROM resumes WHERE id = ?', [r.id]);
    assert.ok(row.archived_at, 'exclusão lógica');
  });

  test('não se candidata a vaga em rascunho ou encerrada (409)', async () => {
    const e = await newEmployer(app);
    const job = await publishedJob(e);
    await e.post(`/api/v1/contratante/vagas/${job.id}/encerrar`);
    const c = await newCandidate(app);
    const r = await uploadResume(c);
    const res = await apply(c, job.id, r.id);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'JOB_NOT_OPEN');
  });

  test('candidato só vê as próprias candidaturas', async () => {
    const e = await newEmployer(app);
    const job = await publishedJob(e);
    const a = await newCandidate(app);
    const b = await newCandidate(app);
    const created = await apply(a, job.id, (await uploadResume(a)).id);
    const mine = await a.get('/api/v1/candidato/candidaturas');
    assert.equal(mine.body.items.length, 1);
    assert.equal((await b.get(`/api/v1/candidato/candidaturas/${created.body.id}`)).status, 404);
    assert.equal((await b.get('/api/v1/candidato/candidaturas')).body.items.length, 0);
  });

  test('URL assinada do próprio currículo baixa o PDF; token adulterado → 404', async () => {
    const c = await newCandidate(app);
    const r = await uploadResume(c);
    const { body } = await c.get(`/api/v1/candidato/curriculos/${r.id}/url`);
    assert.match(body.url, /^\/api\/v1\/arquivos\/.+\..+$/);
    const file = await c.get(body.url).buffer(true);
    assert.equal(file.status, 200);
    assert.equal(file.headers['content-type'], 'application/pdf');
    assert.equal(file.headers['cache-control'], 'no-store');
    assert.equal((await c.get(`${body.url}x`)).status, 404);
  });
});
