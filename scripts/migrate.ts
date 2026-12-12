/* Aplica las migraciones pendientes de db/migrations en la base de DATABASE_URL.
   - En Vercel corre solo en despliegues de PRODUCCIÓN (antes de compilar). Si falla, el
     despliegue se detiene y la versión anterior sigue funcionando.
   - En las previsualizaciones (pull requests) no hace nada, para no tocar la base real.
   - En tu computador: npm run migrate (lee DATABASE_URL del archivo .env). */
import { existsSync } from 'node:fs';
import pg from 'pg';
import { loadMigrations, runMigrations } from '../server/migrate.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const onVercel = !!process.env.VERCEL;
const env = process.env.VERCEL_ENV ?? 'local';

if (onVercel && env !== 'production' && process.env.MIGRATE_PREVIEW !== '1') {
  console.log(`Migraciones omitidas: despliegue de "${env}" (solo se migra en producción).`);
  process.exit(0);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Falta DATABASE_URL: no se pueden aplicar las migraciones.');
  process.exit(1);
}

const migrations = await loadMigrations();
// La URL de Neon trae sslmode=require. El driver "pg" ya lo trata como verify-full (cifrado y
// certificado verificado), pero avisa que cambiará; lo dejamos explícito para mantener esa seguridad.
const connectionString = url.replace(/([?&])sslmode=(require|prefer|verify-ca)\b/, '$1sslmode=verify-full');
const client = new pg.Client({ connectionString });
try {
  await client.connect();
  console.log(`Migraciones (${env}): ${migrations.length} en el proyecto.`);
  const r = await runMigrations(client, migrations);
  console.log(r.applied.length ? `Listo: ${r.applied.length} aplicada(s).` : 'La base ya estaba al día.');
} catch (e) {
  const msg = (e as Error).message;
  console.error(msg.startsWith('Falló la migración')
    ? `\n✗ ${msg}\nNo se aplicó esa migración; la base quedó como estaba antes de ella.`
    : `\n✗ No se pudo conectar a la base (${msg}). Revisa DATABASE_URL. No se aplicó ninguna migración.`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
