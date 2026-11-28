import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeResumeText } from '../../src/domain/sanitize.js';

const resume = `Maria Clara de Souza
maria.souza@email.com | (11) 98765-4321 | +55 11 912345678
linkedin.com/in/mariasouza https://github.com/msouza
CPF: 123.456.789-00
Rua das Flores, 123 - São Paulo
CEP 01234-567
Data de nascimento: 01/02/1995

Experiência
Desenvolvedora React na Empresa X (2020-2024). Clara liderou a migração para TypeScript.
Formação: Ciência da Computação (2019).`;

test('remove nome, e-mail, telefones, links, CPF, CEP, endereço e nascimento', () => {
  const out = sanitizeResumeText(resume, { fullName: 'Maria Clara de Souza' });
  for (const leaked of ['Maria', 'Clara', 'Souza', 'maria.souza@email.com', '98765-4321', '912345678', 'linkedin.com', 'github.com', '123.456.789-00', 'Rua das Flores', '01234-567', '01/02/1995']) {
    assert.ok(!out.includes(leaked), `vazou: ${leaked}`);
  }
});

test('mantém o conteúdo profissional', () => {
  const out = sanitizeResumeText(resume, { fullName: 'Maria Clara de Souza' });
  assert.match(out, /Desenvolvedora React na Empresa X \(2020-2024\)/);
  assert.match(out, /TypeScript/);
  assert.match(out, /Ciência da Computação \(2019\)/);
});

test('não remove partículas do nome (de, da) do texto comum', () => {
  const out = sanitizeResumeText('Formação de nível superior', { fullName: 'Ana de Lima' });
  assert.equal(out, 'Formação de nível superior');
});

test('texto inválido vira string vazia', () => {
  assert.equal(sanitizeResumeText(undefined), '');
});
