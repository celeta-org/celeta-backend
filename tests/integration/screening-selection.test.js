import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/app.js';
import { aiUnavailable } from '../../src/shared/errors/app-error.js';
import {
  apply, fakeAi, newCandidate, newEmployer, publishedJob, setup, skipReason, teardown, uploadResume,
} from '../helpers/app.js';

const vagas = '/api/v1/contratante/vagas';

describe('triagem e seleção em duas fases', { skip: skipReason }, () => {
  let app;
  let ai;
  let ctx;
  let db;
  before(async () => ({ app, ai, ctx, db } = await setup()));
  after(teardown);

  async function scenario(appInstance = app) {
    const e = await newEmployer(appInstance);
    const job = await publishedJob(e);
    const c = await newCandidate(appInstance, 'Joana Pereira Lima');
    const resume = await uploadResume(c);
    const { body: application } = await apply(c, job.id, resume.id);
    return { e, c, job, application, base: `${vagas}/${job.id}/candidaturas/${application.id}` };
  }

  test('triagem: backend calcula score e classificação; IA recebe só texto sanitizado', async () => {
    const { e, base } = await scenario();
    const res = await e.post(`${base}/triagem`);
    assert.equal(res.status, 200);
    // Critérios: React (REQ, 3) e TypeScript (REQ, 2) aparecem; Kubernetes (DES, 1) não.
    assert.equal(res.body.statusTriagem, 'COMPLETED');
    assert.equal(res.body.classificacaoIa, 'ELIGIBLE');
    assert.equal(res.body.score, 83.33);
    assert.equal(res.body.avaliacoes.length, 3);
    const react = res.body.avaliacoes.find((a) => a.nome === 'React');
    assert.equal(react.resultado, 'MET');
    assert.equal(react.evidencia, 'React');
    assert.equal(react.justificativa, 'Cita React.');
    assert.equal(react.confianca, 0.8);

    const sent = ai.calls.screen.at(-1).resumeText;
    for (const leaked of ['Joana', 'Pereira', 'joana.pereira@exemplo.com', '98765-4321']) {
      assert.ok(!sent.includes(leaked), `IA recebeu ${leaked}`);
    }
    // a IA não muda status nem fase
    assert.equal(res.body.status, 'IN_REVIEW');
    assert.equal(res.body.fase, 'BLIND');
  });

  test('obrigatório não atendido → NOT_ELIGIBLE', async () => {
    const e = await newEmployer(app);
    const job = await publishedJob(e, {}, [
      { nome: 'React', tipo: 'REQUIRED', peso: 1 },
      { nome: 'Golang', tipo: 'REQUIRED', peso: 1 },
    ]);
    const c = await newCandidate(app);
    const { body: a } = await apply(c, job.id, (await uploadResume(c)).id);
    const res = await e.post(`${vagas}/${job.id}/candidaturas/${a.id}/triagem`);
    assert.equal(res.body.classificacaoIa, 'NOT_ELIGIBLE');
    assert.equal(res.body.score, 50);
  });

  test('falha da IA → FAILED + REVIEW_REQUIRED, nunca reprovação', async () => {
    const failing = createApp({ ...ctx, ai: fakeAi({ screen: async () => { throw aiUnavailable(); } }) });
    const { e, base } = await scenario(failing);
    const res = await e.post(`${base}/triagem`);
    assert.equal(res.status, 200);
    assert.equal(res.body.statusTriagem, 'FAILED');
    assert.equal(res.body.classificacaoIa, 'REVIEW_REQUIRED');
    assert.equal(res.body.score, null);
    assert.equal(res.body.status, 'IN_REVIEW');
  });

  test('resposta sem avaliações → REVIEW_REQUIRED', async () => {
    const empty = createApp({ ...ctx, ai: fakeAi({ screen: async () => ({ summary: null, evaluations: [] }) }) });
    const { e, base } = await scenario(empty);
    const res = await e.post(`${base}/triagem`);
    assert.equal(res.body.statusTriagem, 'COMPLETED');
    assert.equal(res.body.classificacaoIa, 'REVIEW_REQUIRED');
    assert.ok(res.body.avaliacoes.every((a) => a.resultado === 'INSUFFICIENT_EVIDENCE'));
  });

  test('sem IA configurada → REVIEW_REQUIRED', async () => {
    const noAi = createApp({ ...ctx, ai: null });
    const { e, base } = await scenario(noAi);
    const res = await e.post(`${base}/triagem`);
    assert.equal(res.body.classificacaoIa, 'REVIEW_REQUIRED');
  });

  test('alterar critérios apaga avaliações e devolve a triagem para PENDING', async () => {
    const { e, job, base } = await scenario();
    await e.post(`${base}/triagem`);
    const keep = job.criterios.slice(0, 1).map(({ id, nome, tipo, peso }) => ({ id, nome, tipo, peso }));
    await e.put(`${vagas}/${job.id}/criterios`).send({ criterios: keep, confirmar: true });
    const after = await e.get(base);
    assert.equal(after.body.statusTriagem, 'PENDING');
    assert.equal(after.body.classificacaoIa, null);
    assert.ok(after.body.avaliacoes.every((a) => a.resultado === null));
  });

  test('fase cega: nenhuma identificação na lista nem no detalhe; PDF bloqueado', async () => {
    const { e, c, job, base } = await scenario();
    await e.post(`${base}/triagem`);
    const email = c.body.usuario.email;
    const list = await e.get(`${vagas}/${job.id}/candidaturas`);
    const detail = await e.get(base);
    for (const payload of [JSON.stringify(list.body), JSON.stringify(detail.body)]) {
      for (const leaked of ['Joana', 'Pereira', email, '98765-4321']) {
        assert.ok(!payload.includes(leaked), `fase cega vazou ${leaked}`);
      }
    }
    assert.match(list.body.items[0].pseudonimo, /^Candidato #[0-9A-F]{4}$/);
    assert.equal(list.body.items[0].candidato, undefined);
    assert.match(detail.body.extratoSanitizado, /React e TypeScript/);
    const url = await e.get(`${base}/curriculo/url`);
    assert.equal(url.status, 403);
  });

  test('avançar libera identidade e PDF; transições respeitadas', async () => {
    const { e, c, base } = await scenario();
    const adv = await e.post(`${base}/avancar`);
    assert.equal(adv.status, 200);
    assert.equal(adv.body.status, 'ADVANCED');
    assert.equal(adv.body.fase, 'IDENTIFIED');
    assert.equal(adv.body.candidato.nomeCompleto, 'Joana Pereira Lima');
    assert.equal(adv.body.candidato.email, c.body.usuario.email);
    assert.deepEqual(adv.body.transicoesPermitidas, ['NOT_SELECTED']);

    const { body: link } = await e.get(`${base}/curriculo/url`);
    const pdf = await e.get(link.url).buffer(true);
    assert.equal(pdf.status, 200);

    assert.equal((await e.post(`${base}/avancar`)).status, 409);
    const ns = await e.patch(`${base}/status`).send({ status: 'NOT_SELECTED' });
    assert.equal(ns.status, 200);
    assert.equal(ns.body.fase, 'IDENTIFIED');
    assert.deepEqual(ns.body.transicoesPermitidas, []);
    const again = await e.patch(`${base}/status`).send({ status: 'NOT_SELECTED' });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'INVALID_TRANSITION');

    const mine = await c.get('/api/v1/candidato/candidaturas');
    assert.equal(mine.body.items[0].status, 'NOT_SELECTED');
    assert.equal(mine.body.items[0].classificacaoIa, undefined);
  });

  test('não selecionar na primeira fase mantém BLIND', async () => {
    const { e, base } = await scenario();
    const res = await e.patch(`${base}/status`).send({ status: 'NOT_SELECTED' });
    assert.equal(res.body.fase, 'BLIND');
    assert.equal(res.body.candidato, undefined);
  });

  test('banco rejeita ADVANCED com fase BLIND', async () => {
    const { application } = await scenario();
    await assert.rejects(db.query("UPDATE applications SET status = 'ADVANCED' WHERE id = ?", [application.id]));
  });

  test('contestação exige justificativa e preserva a classificação da IA', async () => {
    const { e, base } = await scenario();
    await e.post(`${base}/triagem`);
    const noReason = await e.patch(`${base}/classificacao`).send({ classificacao: 'NOT_ELIGIBLE' });
    assert.equal(noReason.status, 422);
    const ok = await e
      .patch(`${base}/classificacao`)
      .send({ classificacao: 'REVIEW_REQUIRED', justificativa: 'Experiência citada é antiga, revisar.' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.classificacao, 'REVIEW_REQUIRED');
    assert.equal(ok.body.classificacaoIa, 'ELIGIBLE');
    assert.equal(ok.body.classificacaoContestada, true);
    const filtered = await e.get(`${base.split('/candidaturas/')[0]}/candidaturas?classificacao=REVIEW_REQUIRED`);
    assert.equal(filtered.body.items.length, 1);
  });

  test('ranking ordena por score (nulos por último)', async () => {
    const e = await newEmployer(app);
    const job = await publishedJob(e, {}, [
      { nome: 'React', tipo: 'DESIRABLE', peso: 1 },
      { nome: 'Golang', tipo: 'DESIRABLE', peso: 1 },
    ]);
    const ids = [];
    for (let i = 0; i < 2; i += 1) {
      const c = await newCandidate(app);
      ids.push((await apply(c, job.id, (await uploadResume(c)).id)).body.id);
    }
    await e.post(`${vagas}/${job.id}/candidaturas/${ids[1]}/triagem`);
    const list = await e.get(`${vagas}/${job.id}/candidaturas`);
    assert.equal(list.body.items[0].id, ids[1]);
    assert.equal(list.body.items[0].score, 50);
    assert.equal(list.body.items[1].score, null);
  });
});
