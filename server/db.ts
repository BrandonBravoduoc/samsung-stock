/* Conexión a la base de datos.
   En producción (Vercel) se usa el driver HTTP de Neon: no mantiene conexiones abiertas,
   ideal para funciones serverless. Cada llamada a query() es una transacción propia;
   por eso las operaciones de varios pasos (vender, anular, mover stock) son funciones SQL. */
import { neon } from '@neondatabase/serverless';

export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export function neonDb(url = process.env.DATABASE_URL): Db {
  if (!url) throw new Error('CONFIGURACION: falta DATABASE_URL (la cadena de conexión de Neon)');
  const sql = neon(url);
  return {
    async query<T>(text: string, params: unknown[] = []): Promise<T[]> {
      return (await sql.query(text, params)) as T[];
    },
  };
}
