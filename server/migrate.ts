/* Migraciones de la base de datos.
   Cada archivo de db/migrations (001_..., 002_..., ...) se aplica UNA sola vez, en orden,
   y queda anotado en la tabla schema_migrations. Al publicar en producción, Vercel ejecuta
   las que falten (scripts/migrate.ts), así no hay que correr SQL a mano en Neon.

   Reglas:
   - Para cambiar algo, crea un archivo NUEVO con el número siguiente. No edites uno ya aplicado.
   - Cada archivo corre dentro de una transacción: o se aplica completo o no se aplica nada.
   - Dos despliegues a la vez no chocan: un bloqueo en la base hace que el segundo espere. */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Migration { version: string; name: string; sql: string; checksum: string }

/** Cliente mínimo (lo cumplen pg.Client y pg.PoolClient). */
export interface MigrationClient { query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }

export const MIGRATIONS_DIR = join(process.cwd(), 'db', 'migrations');
const FILE_RE = /^(\d{3,})_([a-z0-9_-]+)\.sql$/i;
const LOCK_KEY = 4_812_771; // número fijo para el bloqueo de migraciones

export async function loadMigrations(dir = MIGRATIONS_DIR): Promise<Migration[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const seen = new Set<string>();
  const out: Migration[] = [];
  for (const f of files) {
    const m = f.match(FILE_RE);
    if (!m?.[1] || !m[2]) throw new Error(`Nombre de migración no válido: ${f} (usa 003_descripcion.sql)`);
    if (seen.has(m[1])) throw new Error(`Hay dos migraciones con el número ${m[1]}`);
    seen.add(m[1]);
    const sql = await readFile(join(dir, f), 'utf8');
    out.push({ version: m[1], name: m[2], sql, checksum: createHash('sha256').update(sql).digest('hex') });
  }
  return out;
}

export interface MigrationReport { applied: string[]; skipped: number; changed: string[] }

export async function runMigrations(client: MigrationClient, migrations: Migration[], log: (m: string) => void = console.log): Promise<MigrationReport> {
  await client.query(`create table if not exists schema_migrations (
    version    text primary key,
    name       text not null,
    checksum   text not null,
    applied_at timestamptz not null default now()
  )`);
  const report: MigrationReport = { applied: [], skipped: 0, changed: [] };
  for (const m of migrations) {
    await client.query('begin');
    try {
      // Bloqueo por transacción: funciona también con el pooler de Neon (PgBouncer).
      await client.query('select pg_advisory_xact_lock($1)', [LOCK_KEY]);
      const { rows } = await client.query('select checksum from schema_migrations where version = $1', [m.version]);
      if (rows[0]) {
        await client.query('commit');
        report.skipped++;
        if (rows[0].checksum !== m.checksum) report.changed.push(`${m.version}_${m.name}`);
        continue;
      }
      await client.query(m.sql);
      await client.query('insert into schema_migrations (version, name, checksum) values ($1, $2, $3)', [m.version, m.name, m.checksum]);
      await client.query('commit');
      report.applied.push(`${m.version}_${m.name}`);
      log(`  ✓ aplicada ${m.version}_${m.name}`);
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw new Error(`Falló la migración ${m.version}_${m.name}: ${(e as Error).message}`);
    }
  }
  for (const c of report.changed) {
    log(`  ⚠ ${c} cambió después de aplicarse; no se vuelve a ejecutar. Para corregir algo, crea una migración nueva.`);
  }
  return report;
}
