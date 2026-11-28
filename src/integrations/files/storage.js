import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Armazenamento privado de PDFs em disco. O banco guarda só a storage key;
 * o nome interno é gerado pelo sistema, nunca o nome enviado pelo usuário.
 */
export function createFileStorage({ dir }) {
  const root = path.resolve(dir);

  const resolveKey = (key) => {
    if (!/^[0-9a-f-]{36}\.pdf$/.test(key)) throw new Error('storage key inválida');
    return path.join(root, key);
  };

  return {
    async save(buffer) {
      await mkdir(root, { recursive: true, mode: 0o700 });
      const key = `${randomUUID()}.pdf`;
      await writeFile(resolveKey(key), buffer, { mode: 0o600, flag: 'wx' });
      return key;
    },
    read(key) {
      return readFile(resolveKey(key));
    },
  };
}
