/* Servidor local para desarrollo: npm run dev  ->  http://localhost:3000
   - Compila src/client/main.ts a public/app.js cada vez que guardas.
   - Atiende POST /api/rpc con el mismo código que usa Vercel.
   - Lee DATABASE_URL y APP_PIN desde el archivo .env.
   Si DATABASE_URL apunta a localhost usa el driver "pg" (Postgres local); si no, el de Neon. */
import { createServer, type IncomingMessage } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import * as esbuild from 'esbuild';
import { authConfigFromEnv } from '../server/auth.js';
import { type Db, neonDb } from '../server/db.js';
import { createHandler } from '../server/handler.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC = join(process.cwd(), 'public');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.csv': 'text/csv', '.map': 'application/json',
};

async function pgDb(url: string): Promise<Db> {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(1082, (v: string) => v); // date como texto, igual que en Neon
  const pool = new pg.Pool({ connectionString: url });
  return { query: async <T>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[] };
}

const url = process.env.DATABASE_URL ?? '';
const db: Db = /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? await pgDb(url) : neonDb(url);
const handle = createHandler(() => db, () => authConfigFromEnv());

const ctx = await esbuild.context({
  entryPoints: ['src/client/main.ts'], bundle: true, format: 'esm', target: 'es2020', sourcemap: true, outfile: 'public/app.js', logLevel: 'info',
});
await ctx.watch();

async function toRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  return new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
    method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
  });
}

createServer(async (req, res) => {
  try {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    if (path === '/api/rpc') {
      const r = await handle(await toRequest(req));
      res.writeHead(r.status, Object.fromEntries(r.headers.entries()));
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    const file = normalize(join(PUBLIC, path === '/' ? 'index.html' : path));
    if (!file.startsWith(PUBLIC)) { res.writeHead(403).end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(data);
  } catch {
    res.writeHead(404).end('No encontrado');
  }
}).listen(PORT, () => console.log(`\nSAMSUNG STOCK en http://localhost:${PORT}\n`));
