import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explainStartupError } from '../../src/shared/utils/startup-errors.js';

const err = (props) => Object.assign(new Error('falha'), props);

test('erro de configuração aponta o .env', () => {
  const msg = explainStartupError(err({ isConfigError: true, message: 'Configuração inválida:\n  - DATABASE_URL: não definida' }));
  assert.match(msg, /DATABASE_URL: não definida/);
  assert.match(msg, /\.env\.example/);
});

test('MySQL fora do ar sugere Docker e MySQL local', () => {
  const msg = explainStartupError(err({ code: 'ECONNREFUSED' }));
  assert.match(msg, /docker compose up -d mysql/);
  assert.match(msg, /Sem Docker/);
});

test('senha errada, banco sem tabelas e porta ocupada têm mensagem própria', () => {
  assert.match(explainStartupError(err({ code: 'ER_ACCESS_DENIED_ERROR' })), /usuário ou a senha/);
  assert.match(explainStartupError(err({ code: 'ER_NO_SUCH_TABLE' })), /npm run migrate/);
  assert.match(explainStartupError(err({ code: 'EADDRINUSE' })), /PORT/);
});

test('erro desconhecido mostra código e mensagem', () => {
  assert.equal(explainStartupError(err({ code: 'XYZ' })), 'Erro inesperado ao iniciar: [XYZ] falha');
});
