import mysql from 'mysql2/promise';

/**
 * Cria o pool MySQL. Datas em UTC; DECIMAL volta como número.
 */
export function createPool(databaseUrl, options = {}) {
  return mysql.createPool({
    uri: databaseUrl,
    timezone: 'Z',
    dateStrings: false,
    decimalNumbers: true,
    supportBigNumbers: true,
    waitForConnections: true,
    connectionLimit: 10,
    ...options,
  });
}

/**
 * Executa `fn` dentro de uma transação. `fn` recebe a conexão.
 */
export async function withTransaction(pool, fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
