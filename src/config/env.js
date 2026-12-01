import { z } from 'zod';

// No Zod 4 o valor de .default() já é o de saída (boolean), não passa pelo transform.
const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3333),
  DATABASE_URL: z.string().min(1),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  COOKIE_SECURE: bool.default(false),
  FILE_URL_SECRET: z.string().min(32),
  FILE_URL_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  UPLOAD_DIR: z.string().default('./storage/resumes'),
  UPLOAD_MAX_BYTES: z.coerce.number().int().positive().default(5 * 1024 * 1024),
  AI_PROVIDER_URL: z.string().url().default('https://api.openai.com/v1/chat/completions'),
  AI_API_KEY: z.string().optional().default(''),
  AI_MODEL: z.string().default('gpt-4o-mini'),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
  AI_MAX_INPUT_CHARS: z.coerce.number().int().positive().default(12000),
  RATE_LIMIT_ENABLED: bool.default(true),
  RATE_LIMIT_AUTH: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_UPLOAD: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_AI: z.coerce.number().int().positive().default(30),
});

export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${env[i.path[0]] === undefined ? 'não definida' : i.message}`);
    const err = new Error(`Configuração inválida:\n${lines.join('\n')}`);
    err.isConfigError = true;
    throw err;
  }
  const c = parsed.data;
  return {
    env: c.NODE_ENV,
    port: c.PORT,
    databaseUrl: c.DATABASE_URL,
    session: {
      ttlMs: c.SESSION_TTL_HOURS * 60 * 60 * 1000,
      cookieName: 'celeta_sessao',
      secure: c.COOKIE_SECURE,
    },
    files: {
      dir: c.UPLOAD_DIR,
      maxBytes: c.UPLOAD_MAX_BYTES,
      urlSecret: c.FILE_URL_SECRET,
      urlTtlSeconds: c.FILE_URL_TTL_SECONDS,
    },
    ai: {
      url: c.AI_PROVIDER_URL,
      apiKey: c.AI_API_KEY,
      model: c.AI_MODEL,
      timeoutMs: c.AI_TIMEOUT_MS,
      maxInputChars: c.AI_MAX_INPUT_CHARS,
    },
    rateLimit: {
      enabled: c.RATE_LIMIT_ENABLED,
      auth: c.RATE_LIMIT_AUTH,
      upload: c.RATE_LIMIT_UPLOAD,
      ai: c.RATE_LIMIT_AI,
    },
  };
}
