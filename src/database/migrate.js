import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { failStartup } from '../shared/utils/startup-errors.js';

// As migrations ficam na raiz do repositório: database/migrations/*.sql
const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../database/migrations');

/**
 * Aplica as migrations SQL em ordem, uma única vez cada.
 * A conexão é aberta sem banco porque a 001 cria o `celeta_db`.
 */
export async function migrate(databaseUrl, { log = console.log } = {}) {
  const url = new URL(databaseUrl);
  const database = url.pathname.replace(/^\//, '') || 'celeta_db';
  url.pathname = '/';

  const conn = await mysql.createConnection({ uri: url.toString(), multipleStatements: true, timezone: 'Z' });
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    await conn.query(`USE \`${database}\``);
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(255) NOT NULL PRIMARY KEY,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB`);

    const [rows] = await conn.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      let sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      // A 001 fixa o nome celeta_db; respeitamos o banco escolhido na URL.
      sql = sql
        .replace(/CREATE DATABASE IF NOT EXISTS celeta_db[\s\S]*?;/i, '')
        .replace(/USE celeta_db;/i, '');
      await conn.query(sql);
      await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
      log(`migration aplicada: ${file}`);
    }
  } finally {
    await conn.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    const err = new Error('Configuração inválida:\n  - DATABASE_URL: não definida');
    err.isConfigError = true;
    failStartup(err, 'Migration');
  }
  migrate(databaseUrl)
    .then(() => console.log('✔ Banco pronto: migrations em dia.'))
    .catch((err) => failStartup(err, 'Migration'));
}
