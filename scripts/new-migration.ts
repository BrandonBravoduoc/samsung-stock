/* Crea el archivo de la siguiente migración.
   Uso:  npm run migration -- precios-enero
   ->    db/migrations/003_precios_enero.sql  (el número se calcula solo) */
import { existsSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MIGRATIONS_DIR } from '../server/migrate.js';

const raw = process.argv.slice(2).join(' ').trim();
const name = raw.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
if (!name) {
  console.error('Indica un nombre. Ejemplo: npm run migration -- precios-enero');
  process.exit(1);
}
const nums = existsSync(MIGRATIONS_DIR) ? (await readdir(MIGRATIONS_DIR)).map((f) => parseInt(f, 10)).filter((n) => !Number.isNaN(n)) : [];
const next = String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0');
const file = join(MIGRATIONS_DIR, `${next}_${name}.sql`);
await writeFile(file, `-- ${next} · ${raw}
-- Se aplica sola en Neon al publicar en producción (una única vez).
-- Ejemplos:
--   Cambiar precios de un modelo por su código:
--     update products set price = 349990, cmr_price = 339990, normal_price = 629990,
--            offer_until = date '2027-01-15', prices_checked_at = current_date
--     where short_code = '80758957';
--   Agregar una columna:
--     alter table products add column if not exists garantia_meses int;

`);
console.log(`Creada ${file}\nEscribe el SQL, haz commit y push: se aplicará al publicar en producción.`);
