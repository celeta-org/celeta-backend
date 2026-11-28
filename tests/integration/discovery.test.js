import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/app.js';
import { aiUnavailable } from '../../src/shared/errors/app-error.js';
import { client, fakeAi, newCandidate, newEmployer, publishedJob, setup, skipReason, teardown } from '../helpers/app.js';

describe('descoberta: listagem pública, busca e mural', { skip: skipReason }, () => {
  let app;
  let ctx;
  let ai;
  before(async () => {
    ({ app, ctx, ai } = await setup());
    const e = await newEmployer(app);
    await publishedJob(e, {
      titulo: 'Desenvolvedora Frontend React',
      descricao: 'Construir interfaces web com React, TypeScript e testes automatizados.',
      modalidade: 'REMOTE',
      senioridade: 'MID',
      areaProfissional: 'Tecnologia',
    });
    await publishedJob(e, {
      titulo: 'Analista Financeiro',
      descricao: 'Planejamento orçamentário, conciliação bancária e relatórios gerenciais.',
      modalidade: 'ONSITE',
      senioridade: 'SENIOR',
      areaProfissional: 'Finanças',
    });
    await e.post('/api/v1/contratante/vagas').send({
      titulo: 'Rascunho Frontend React',
      descricao: 'Esta vaga ainda é um rascunho e não pode aparecer publicamente.',
    });
  });
  after(teardown);

  test('GET /vagas lista só publicadas, com filtros e texto', async () => {
    const all = await client(app).get('/api/v1/vagas');
    assert.equal(all.status, 200);
    assert.equal(all.body.items.length, 2);
    assert.ok(all.body.items.every((v) => v.status === 'PUBLISHED' && v.criterios === undefined));

    const remote = await client(app).get('/api/v1/vagas?modalidade=REMOTE');
    assert.deepEqual(remote.body.items.map((v) => v.titulo), ['Desenvolvedora Frontend React']);

    const text = await client(app).get(`/api/v1/vagas?q=${encodeURIComponent('conciliação')}`);
    assert.deepEqual(text.body.items.map((v) => v.titulo), ['Analista Financeiro']);
  });

  test('busca com IA interpreta a consulta (modo SEMANTICA)', async () => {
    const res = await client(app).get(`/api/v1/vagas/busca?q=${encodeURIComponent('quero trabalhar de casa com interfaces')}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.modo, 'SEMANTICA');
    assert.equal(res.body.interpretacao.filtros.modalidade, 'REMOTE');
    assert.equal(res.body.items[0].titulo, 'Desenvolvedora Frontend React');
    assert.equal(ai.calls.interpretSearch.length, 1);
  });

  test('busca sem IA ou com falha cai para textual e avisa', async () => {
    for (const aiImpl of [null, fakeAi({ interpretSearch: async () => { throw aiUnavailable(); } })]) {
      const a = createApp({ ...ctx, ai: aiImpl });
      const res = await client(a).get('/api/v1/vagas/busca?q=React');
      assert.equal(res.status, 200);
      assert.equal(res.body.modo, 'TEXTUAL');
      assert.ok(res.body.aviso);
      assert.equal(res.body.items[0].titulo, 'Desenvolvedora Frontend React');
    }
  });

  test('mural recomenda pelo perfil e indica perfil incompleto', async () => {
    const c = await newCandidate(app);
    const empty = await c.get('/api/v1/candidato/mural');
    assert.equal(empty.status, 200);
    assert.equal(empty.body.perfilIncompleto, true);
    assert.equal(empty.body.items.length, 2);

    const patch = await c.patch('/api/v1/candidato/perfil').send({
      areaProfissional: 'Tecnologia',
      competencias: ['React', 'TypeScript'],
      objetivos: 'Atuar com frontend',
      momentoCarreira: 'EXPERIENCED',
    });
    assert.equal(patch.status, 200);
    assert.equal(patch.body.perfilCompleto, true);

    const mural = await c.get('/api/v1/candidato/mural');
    assert.equal(mural.body.perfilIncompleto, false);
    assert.equal(mural.body.items[0].titulo, 'Desenvolvedora Frontend React');
    assert.ok(mural.body.items[0].motivos.some((m) => m.includes('React')));
  });

  test('contratante: CNPJ normalizado e validado', async () => {
    const e = await newEmployer(app);
    const ok = await e.patch('/api/v1/contratante/perfil').send({ cnpj: '12.345.678/0001-90' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.cnpj, '12345678000190');
    assert.equal((await e.patch('/api/v1/contratante/perfil').send({ cnpj: '123' })).status, 422);
  });
});
