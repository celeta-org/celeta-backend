import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Sobe a API como um processo de verdade, como na máquina de quem acabou de clonar.
const server = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/server.js');
const run = (env) =>
  spawnSync(process.execPath, [server], {
    cwd: mkdtempSync(path.join(os.tmpdir(), 'celeta-start-')),
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
    timeout: 20000,
  });

test('sem .env: mensagem diz quais variáveis faltam e como criar o .env', () => {
  const r = run({});
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DATABASE_URL: não definida/);
  assert.match(r.stderr, /FILE_URL_SECRET: não definida/);
  assert.match(r.stderr, /\.env\.example/);
  assert.doesNotMatch(r.stderr, /at .+\.js:\d+/, 'sem stack trace');
});

test('MySQL fora do ar: mensagem diz como subir o banco', () => {
  const r = run({ DATABASE_URL: 'mysql://root:root@127.0.0.1:1/celeta_db', FILE_URL_SECRET: 'x'.repeat(40) });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Não foi possível conectar ao MySQL/);
  assert.match(r.stderr, /docker compose up -d mysql/);
});
