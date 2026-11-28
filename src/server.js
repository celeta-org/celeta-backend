import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createPool } from './database/pool.js';
import { createAiProvider } from './integrations/ai/ai-provider.js';
import { extractPdfText } from './integrations/files/pdf-text.js';
import { createFileStorage } from './integrations/files/storage.js';

const config = loadConfig();
const db = createPool(config.databaseUrl);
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
  console.log(`Celeta API ouvindo na porta ${config.port}${ai ? '' : ' (IA desativada: modo reduzido)'}`);
});

const shutdown = () => {
  server.close(() => db.end().finally(() => process.exit(0)));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
