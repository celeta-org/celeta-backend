import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createPool } from './database/pool.js';
import { createAiProvider } from './integrations/ai/ai-provider.js';
import { extractPdfText } from './integrations/files/pdf-text.js';
import { createFileStorage } from './integrations/files/storage.js';
import { failStartup } from './shared/utils/startup-errors.js';

async function main() {
  const config = loadConfig();
  const db = createPool(config.databaseUrl);

  // Falha cedo e com mensagem clara se o banco não responde ou não foi migrado.
  await db.query('SELECT 1 FROM users LIMIT 1');

  const ai = createAiProvider(config.ai);
  const app = createApp({
    config,
    db,
    ai,
    storage: createFileStorage({ dir: config.files.dir }),
    extractText: extractPdfText,
    logger: console,
  });

  const server = app.listen(config.port, () => {
    console.log(`Celeta API ouvindo em http://localhost:${config.port}/api/v1${ai ? '' : ' (IA desativada: modo reduzido)'}`);
  });
  server.on('error', (err) => failStartup(err));

  const shutdown = () => server.close(() => db.end().finally(() => process.exit(0)));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => failStartup(err));
