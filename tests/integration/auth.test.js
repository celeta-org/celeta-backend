import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { withTransaction } from '../../src/database/pool.js';
import { client, newCandidate, newEmployer, setup, skipReason, teardown } from '../helpers/app.js';

describe('autenticação e cadastro', { skip: skipReason }, () => {
  let app;
  let db;
  before(async () => ({ app, db } = await setup()));
  after(teardown);

  test('cadastro de candidato cria usuário, perfil e sessão (cookie HttpOnly)', async () => {
    const c = client(app);
    const res = await c.post('/api/v1/auth/cadastro').send({
      papel: 'CANDIDATE', email: 'Ana@Teste.com', senha: 'senha-segura-123', aceiteTermos: true, nomeCompleto: 'Ana Souza',
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.usuario.email, 'ana@teste.com');
    assert.equal(res.body.usuario.papel, 'CANDIDATE');
    assert.equal(res.body.perfil.nomeCompleto, 'Ana Souza');
    assert.match(res.headers['set-cookie'][0], /celeta_sessao=.+HttpOnly/i);
    assert.match(res.headers['set-cookie'][0], /SameSite=Lax/i);

    const [[u]] = await db.query('SELECT password_hash FROM users WHERE email = ?', ['ana@teste.com']);
    assert.match(u.password_hash, /^\$argon2id\$/);
    const [[s]] = await db.query('SELECT token_hash FROM auth_sessions LIMIT 1');
    assert.match(s.token_hash, /^[0-9a-f]{64}$/);

    const me = await c.get('/api/v1/auth/sessao');
    assert.equal(me.status, 200);
    assert.equal(me.body.usuario.email, 'ana@teste.com');
  });

  test('cadastro de contratante cria perfil de contratante', async () => {
    const e = await newEmployer(app);
    assert.equal(e.body.usuario.papel, 'EMPLOYER');
    assert.equal(e.body.perfil.nomeEmpresa, 'Empresa Exemplo');
    assert.equal(e.body.perfil.nomeContato, 'Carlos Recrutador');
  });

  test('e-mail duplicado → 409 e nenhum perfil órfão', async () => {
    const body = { papel: 'CANDIDATE', email: 'dup@teste.com', senha: 'senha-segura-123', aceiteTermos: true, nomeCompleto: 'Um' + 'a' };
    assert.equal((await client(app).post('/api/v1/auth/cadastro').send(body)).status, 201);
    const again = await client(app).post('/api/v1/auth/cadastro').send({ ...body, papel: 'EMPLOYER', nomeContato: 'X Y', nomeEmpresa: 'Z Z' });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'EMAIL_IN_USE');
    const [[{ n }]] = await db.query(
      'SELECT COUNT(*) AS n FROM employer_profiles ep JOIN users u ON u.id = ep.user_id WHERE u.email = ?',
      ['dup@teste.com'],
    );
    assert.equal(Number(n), 0);
  });

  test('cadastro é atômico: falha no perfil desfaz o usuário', async () => {
    await assert.rejects(
      withTransaction(db, async (conn) => {
        await conn.query("INSERT INTO users (id, email, password_hash, role) VALUES (UUID(), 'atom@teste.com', 'h', 'CANDIDATE')");
        await conn.query('INSERT INTO candidate_profiles (id, user_id, full_name) VALUES (UUID(), UUID(), NULL)');
      }),
    );
    const [[{ n }]] = await db.query("SELECT COUNT(*) AS n FROM users WHERE email = 'atom@teste.com'");
    assert.equal(Number(n), 0);
  });

  test('validação: sem aceite dos termos e senha curta → 422', async () => {
    const res = await client(app).post('/api/v1/auth/cadastro').send({
      papel: 'CANDIDATE', email: 'x@teste.com', senha: '123', aceiteTermos: false, nomeCompleto: 'Xx',
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(res.body.details));
  });

  test('login com senha errada → 401; correta → 200', async () => {
    const c = await newCandidate(app);
    const email = c.body.usuario.email;
    const bad = await client(app).post('/api/v1/auth/login').send({ email, senha: 'errada-123' });
    assert.equal(bad.status, 401);
    const ok = await client(app).post('/api/v1/auth/login').send({ email, senha: 'senha-segura-123' });
    assert.equal(ok.status, 200);
  });

  test('logout revoga a sessão no banco', async () => {
    const c = await newCandidate(app);
    assert.equal((await c.post('/api/v1/auth/logout')).status, 204);
    assert.equal((await c.get('/api/v1/auth/sessao')).status, 401);
    const [[{ n }]] = await db.query('SELECT COUNT(*) AS n FROM auth_sessions WHERE revoked_at IS NOT NULL');
    assert.ok(Number(n) >= 1);
  });

  test('sem cabeçalho X-Requested-With → 403 em requisições que alteram estado', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'a@b.com', senha: 'x' });
    assert.equal(res.status, 403);
  });

  test('erros seguem o formato { code, message }', async () => {
    const res = await client(app).get('/api/v1/auth/sessao');
    assert.equal(res.status, 401);
    assert.deepEqual(Object.keys(res.body).sort(), ['code', 'message']);
  });
});
