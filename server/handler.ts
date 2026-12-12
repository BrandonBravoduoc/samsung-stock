/* Punto de entrada HTTP: POST /api/rpc con { action, params }.
   Todas las acciones, salvo login y session, exigen la cookie de sesión. */
import { ZodError } from 'zod';
import type { Action, ApiErrorBody } from '../src/shared/types.js';
import { actions, BusinessError, schemas } from './actions.js';
import { type AuthConfig, clearCookie, createToken, pinMatches, readCookie, sessionCookie, verifyToken } from './auth.js';
import type { Db } from './db.js';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
const fail = (code: string, message: string, status = 400): Response =>
  json({ error: { code, message } } satisfies ApiErrorBody, status);

// Freno simple contra adivinar el PIN: 5 intentos fallidos por IP cada 10 minutos.
// Vive en memoria de la función, así que es un freno "de buena fe", no una garantía.
const failures = new Map<string, { count: number; until: number }>();
const MAX_FAILS = 5, WINDOW_MS = 10 * 60_000;
const clientIp = (req: Request): string =>
  req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'local';

/** Traduce errores de Postgres ("CODIGO: mensaje" de las funciones SQL, o códigos SQLSTATE). */
function dbError(e: unknown): { code: string; message: string } | null {
  if (!e || typeof e !== 'object') return null;
  const err = e as { code?: string; message?: string; constraint?: string; detail?: string };
  const msg = String(err.message ?? '');
  const biz = msg.match(/^([A-Z_]{4,}): (.*)$/s);
  if (biz?.[1] && biz[2]) return { code: biz[1], message: biz[2] };
  if (err.code === '23505') {
    const upc = /upc/i.test(`${err.constraint ?? ''} ${msg} ${err.detail ?? ''}`);
    return { code: 'DUPLICADO', message: upc ? 'Ya existe un producto activo con ese UPC.' : 'Ya existe un producto activo con ese código corto.' };
  }
  if (err.code === '23514') return { code: 'DATO_INVALIDO', message: 'Algún dato no cumple las reglas (revisa UPC, pulgadas y precio).' };
  if (err.code === '22P02') return { code: 'DATO_INVALIDO', message: 'Formato de dato no válido.' };
  // Problemas de configuración de la base: se explican claro en vez de "error inesperado".
  if (err.code === '42P01' || err.code === '42883') {
    return { code: 'BASE_SIN_TABLAS', message: 'La base de datos no tiene las tablas. Ejecuta db/schema.sql en el SQL Editor de Neon y vuelve a intentar.' };
  }
  if (err.code === '28P01' || err.code === '28000') {
    return { code: 'BASE_CREDENCIALES', message: 'Neon rechazó el usuario o la clave. Revisa DATABASE_URL en Vercel (copia de nuevo la connection string).' };
  }
  if (err.code === '3D000') {
    return { code: 'BASE_NO_EXISTE', message: 'La base de datos indicada en DATABASE_URL no existe en Neon. Revisa el nombre al final de la URL.' };
  }
  if (/connection string|fetch failed|ENOTFOUND|ECONNREFUSED|getaddrinfo|Error connecting to database/i.test(msg)) {
    return { code: 'BASE_CONEXION', message: 'No se pudo conectar a Neon. Revisa que DATABASE_URL en Vercel sea la connection string completa (empieza con postgresql://).' };
  }
  return null;
}

export function createHandler(getDb: () => Db, getAuth: () => AuthConfig) {
  return async function handle(req: Request): Promise<Response> {
    if (req.method !== 'POST') return fail('METODO', 'Usa POST', 405);
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) return fail('FORMATO', 'Se espera JSON', 415);

    let auth: AuthConfig;
    try { auth = getAuth(); } catch (e) { return fail('CONFIGURACION', (e as Error).message.replace(/^CONFIGURACION: /, ''), 500); }

    let body: { action?: unknown; params?: unknown };
    try { body = (await req.json()) as typeof body; } catch { return fail('FORMATO', 'JSON no válido'); }
    const action = body.action as Action;
    if (typeof action !== 'string' || !(action in schemas)) return fail('ACCION', 'Acción desconocida', 404);

    const authed = verifyToken(readCookie(req), auth);

    try {
      const params = schemas[action].parse(body.params ?? {}) as Record<string, unknown>;

      if (action === 'session') return json({ authenticated: authed });
      if (action === 'logout') return json({ ok: true }, 200, { 'set-cookie': clearCookie(req) });
      if (action === 'login') {
        const ip = clientIp(req), now = Date.now(), f = failures.get(ip);
        if (f && f.until > now && f.count >= MAX_FAILS) {
          return fail('BLOQUEADO', 'Demasiados intentos. Espera unos minutos y vuelve a probar.', 429);
        }
        if (!pinMatches(String(params.pin ?? ''), auth)) {
          const next = f && f.until > now ? { count: f.count + 1, until: f.until } : { count: 1, until: now + WINDOW_MS };
          failures.set(ip, next);
          await new Promise((r) => setTimeout(r, 400));
          return fail('PIN_INCORRECTO', 'PIN incorrecto.', 401);
        }
        failures.delete(ip);
        return json({ ok: true }, 200, { 'set-cookie': sessionCookie(createToken(auth), req) });
      }

      if (!authed) return fail('SIN_SESION', 'Tu sesión expiró. Ingresa el PIN de nuevo.', 401);
      const impl = actions[action] as (db: Db, p: unknown) => Promise<unknown>;
      return json(await impl(getDb(), params));
    } catch (e) {
      if (e instanceof ZodError) {
        const first = e.issues[0];
        return fail('DATO_INVALIDO', first ? `${first.path.join('.') || 'datos'}: ${first.message}` : 'Datos no válidos');
      }
      if (e instanceof BusinessError) return fail(e.code, e.message, e.status);
      const mapped = dbError(e);
      if (mapped) return fail(mapped.code, mapped.message, mapped.code === 'STOCK_INSUFICIENTE' ? 409 : 400);
      console.error('[rpc]', action, e);
      const msg = String((e as Error)?.message ?? '');
      if (msg.startsWith('CONFIGURACION: ')) return fail('CONFIGURACION', msg.slice(15), 500);
      return fail('ERROR', 'Error inesperado del servidor. Vuelve a intentar.', 500);
    }
  };
}
