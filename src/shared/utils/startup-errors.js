/**
 * Mensagens claras para os erros mais comuns ao subir a API ou rodar as migrations.
 * Cada uma diz o que aconteceu e o que fazer, sem stack trace.
 */
const HINTS = {
  CONFIG: (err) =>
    `${err.message}\n` +
    '→ Crie o arquivo .env a partir do .env.example (copy .env.example .env no Windows, cp no Linux/Mac)\n' +
    '  e confira as variáveis listadas acima. O .env fica na raiz do celeta-backend.',
  ECONNREFUSED: () =>
    'Não foi possível conectar ao MySQL: nada respondeu no host e porta da DATABASE_URL.\n' +
    '→ Com Docker: rode "docker compose up -d mysql" e espere uns 20 segundos.\n' +
    '→ Sem Docker: confira se o serviço do MySQL 8 está rodando e se a porta na DATABASE_URL está certa.',
  ENOTFOUND: () =>
    'O host da DATABASE_URL não existe.\n→ Para MySQL na sua máquina, use 127.0.0.1 (ex.: mysql://root:root@127.0.0.1:3306/celeta_db).',
  ER_ACCESS_DENIED_ERROR: () =>
    'O MySQL recusou o usuário ou a senha da DATABASE_URL.\n' +
    '→ Ajuste usuário e senha no .env. No Docker Compose o padrão é root/root.',
  ER_BAD_DB_ERROR: () =>
    'O banco informado na DATABASE_URL não existe.\n→ Rode "npm run migrate": ele cria o banco e as tabelas.',
  ER_NO_SUCH_TABLE: () =>
    'O banco existe, mas as tabelas não.\n→ Rode "npm run migrate" antes de "npm run dev".',
  ER_NOT_SUPPORTED_AUTH_MODE: () =>
    'O MySQL usa um modo de autenticação que o driver não aceita.\n→ Use MySQL 8.0.16 ou mais novo.',
  EADDRINUSE: () =>
    'A porta da API já está em uso por outro programa.\n→ Feche o outro processo ou mude a variável PORT no .env.',
};

export function explainStartupError(err) {
  const key = err?.isConfigError ? 'CONFIG' : err?.code;
  const hint = HINTS[key];
  if (hint) return hint(err);
  return `Erro inesperado ao iniciar: ${err?.code ? `[${err.code}] ` : ''}${err?.message ?? err}`;
}

/** Imprime a explicação e encerra o processo com código 1. */
export function failStartup(err, context = 'Celeta API') {
  console.error(`\n✖ ${context} não iniciou.\n\n${explainStartupError(err)}\n`);
  if (process.env.DEBUG) console.error(err);
  process.exit(1);
}
