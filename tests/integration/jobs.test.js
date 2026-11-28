import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/app.js';
import { client, newCandidate, newEmployer, publishedJob, setup, skipReason, teardown } from '../helpers/app.js';

const base = '/api/v1/contratante/vagas';
const draft = (e, extra = {}) =>
  e.post(base).send({
    titulo: 'Analista de Dados',
    descricao: 'Analisar dados de produto com SQL e Python, apoiando decisões do time.',
    modalidade: 'HYBRID',
    ...extra,
  });

describe('vagas e critérios', { skip: skipReason }, () => {
  let app;
  let ai;
  let ctx;
  let db;
  before(async () => ({ app, ai, ctx, db } = await setup()));
  after(teardown);

  test('vaga nasce DRAFT com slug', async () => {
    const e = await newEmployer(app);
    const res = await draft(e);
    assert.equal(res.status, 201);
    assert.equal(res.body.status, 'DRAFT');
    assert.match(res.body.slug, /^analista-de-dados-[0-9a-f]{6}$/);
    assert.deepEqual(res.body.criterios, []);
  });

  test('não publica sem critérios confirmados', async () => {
    const e = await newEmployer(app);
    const { body: job } = await draft(e);
    const r1 = await e.post(`${base}/${job.id}/publicar`);
    assert.equal(r1.status, 409);
    assert.equal(r1.body.code, 'CRITERIA_NOT_CONFIRMED');

    const r2 = await e.put(`${base}/${job.id}/criterios`).send({ criterios: [{ nome: 'SQL', tipo: 'REQUIRED', peso: 2 }] });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.criteriosConfirmadosEm, null);
    assert.equal(r2.body.criterios[0].origem, 'EMPLOYER');
    assert.equal((await e.post(`${base}/${job.id}/publicar`)).status, 409);

    const r3 = await e.post(`${base}/${job.id}/criterios/confirmar`);
    assert.equal(r3.status, 200);
    assert.ok(r3.body.criteriosConfirmadosEm);
    const r4 = await e.post(`${base}/${job.id}/publicar`);
    assert.equal(r4.status, 200);
    assert.equal(r4.body.status, 'PUBLISHED');
    assert.ok(r4.body.publicadaEm);
  });

  test('confirmar sem critérios → 409', async () => {
    const e = await newEmployer(app);
    const { body: job } = await draft(e);
    const r = await e.post(`${base}/${job.id}/criterios/confirmar`);
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'NO_CRITERIA');
  });

  test('alterar critérios limpa a confirmação (rascunho)', async () => {
    const e = await newEmployer(app);
    const { body: job } = await draft(e);
    await e.put(`${base}/${job.id}/criterios`).send({ criterios: [{ nome: 'SQL', tipo: 'REQUIRED', peso: 2 }], confirmar: true });
    const changed = await e.put(`${base}/${job.id}/criterios`).send({ criterios: [{ nome: 'Python', tipo: 'DESIRABLE', peso: 1 }] });
    assert.equal(changed.body.criteriosConfirmadosEm, null);
    assert.equal(changed.body.criterios.length, 1);
  });

  test('vaga publicada exige reconfirmação ao alterar critérios', async () => {
    const e = await newEmployer(app);
    const job = await publishedJob(e);
    const keep = job.criterios.map(({ id, nome, tipo, peso, origem }) => ({ id, nome, tipo, peso, origem }));
    const r1 = await e.put(`${base}/${job.id}/criterios`).send({ criterios: keep });
    assert.equal(r1.status, 409);
    assert.equal(r1.body.code, 'CONFIRMATION_REQUIRED');
    const r2 = await e.put(`${base}/${job.id}/criterios`).send({ criterios: keep.slice(0, 2), confirmar: true });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.criterios.length, 2);
    assert.ok(r2.body.criteriosConfirmadosEm);
  });

  test('peso fora de 0 < peso ≤ 10 → 422', async () => {
    const e = await newEmployer(app);
    const { body: job } = await draft(e);
    const r = await e.put(`${base}/${job.id}/criterios`).send({ criterios: [{ nome: 'SQL', tipo: 'REQUIRED', peso: 11 }] });
    assert.equal(r.status, 422);
  });

  test('critério de outra vaga não pode ser reaproveitado', async () => {
    const e = await newEmployer(app);
    const other = await publishedJob(e);
    const { body: job } = await draft(e);
    const r = await e.put(`${base}/${job.id}/criterios`).send({
      criterios: [{ id: other.criterios[0].id, nome: 'X', tipo: 'REQUIRED', peso: 1 }],
    });
    assert.equal(r.status, 422);
  });

  test('sugestões da IA não são salvas nem publicam a vaga', async () => {
    const e = await newEmployer(app);
    const { body: job } = await draft(e);
    const r = await e.post(`${base}/${job.id}/criterios/sugestoes`);
    assert.equal(r.status, 200);
    assert.equal(r.body.criterios[0].origem, 'AI_SUGGESTED');
    assert.equal(ai.calls.suggestCriteria.at(-1).title, 'Analista de Dados');
    const after = await e.get(`${base}/${job.id}`);
    assert.deepEqual(after.body.criterios, []);
    assert.equal(after.body.status, 'DRAFT');
  });

  test('sem IA configurada, sugestões → 503 (preenchimento manual)', async () => {
    const noAi = createApp({ ...ctx, ai: null });
    const e = await newEmployer(noAi);
    const { body: job } = await draft(e);
    const r = await e.post(`${base}/${job.id}/criterios/sugestoes`);
    assert.equal(r.status, 503);
    assert.equal(r.body.code, 'AI_UNAVAILABLE');
  });

  test('encerrar: só vaga publicada; depois não aceita edição', async () => {
    const e = await newEmployer(app);
    const { body: d } = await draft(e);
    assert.equal((await e.post(`${base}/${d.id}/encerrar`)).status, 409);
    const job = await publishedJob(e);
    const closed = await e.post(`${base}/${job.id}/encerrar`);
    assert.equal(closed.status, 200);
    assert.equal(closed.body.status, 'CLOSED');
    assert.equal((await e.patch(`${base}/${job.id}`).send({ titulo: 'Novo título' })).status, 409);
  });

  test('listagem do contratante com contagem de candidaturas', async () => {
    const e = await newEmployer(app);
    await publishedJob(e);
    await draft(e);
    const r = await e.get(`${base}?limite=1`);
    assert.equal(r.status, 200);
    assert.equal(r.body.items.length, 1);
    assert.ok(r.body.nextCursor);
    assert.equal(typeof r.body.items[0].totalCandidaturas, 'number');
    const p2 = await e.get(`${base}?limite=1&cursor=${r.body.nextCursor}`);
    assert.equal(p2.body.items.length, 1);
  });

  test('outro contratante não vê nem altera a vaga (404)', async () => {
    const owner = await newEmployer(app);
    const intruder = await newEmployer(app);
    const job = await publishedJob(owner);
    assert.equal((await intruder.get(`${base}/${job.id}`)).status, 404);
    assert.equal((await intruder.post(`${base}/${job.id}/encerrar`)).status, 404);
    assert.equal((await intruder.get(`${base}/${job.id}/candidaturas`)).status, 404);
  });

  test('candidato não acessa a área do contratante (403); visitante → 401', async () => {
    const c = await newCandidate(app);
    assert.equal((await c.get(base)).status, 403);
    assert.equal((await client(app).get(base)).status, 401);
  });

  test('vaga pública por slug não expõe critérios; rascunho não aparece', async () => {
    const e = await newEmployer(app);
    const job = await publishedJob(e);
    const pub = await client(app).get(`/api/v1/vagas/${job.slug}`);
    assert.equal(pub.status, 200);
    assert.equal(pub.body.empresa.nome, 'Empresa Exemplo');
    assert.equal(pub.body.criterios, undefined);
    const { body: d } = await draft(e);
    assert.equal((await client(app).get(`/api/v1/vagas/${d.slug}`)).status, 404);
    const [[row]] = await db.query('SELECT status FROM jobs WHERE id = ?', [d.id]);
    assert.equal(row.status, 'DRAFT');
  });
});
