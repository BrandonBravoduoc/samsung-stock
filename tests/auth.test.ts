/* Pruebas del acceso con PIN y de la API sin base de datos real. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { authConfigFromEnv, createToken, pinMatches, verifyToken } from '../server/auth.js';
import type { Db } from '../server/db.js';
import { createHandler } from '../server/handler.js';

const cfg = authConfigFromEnv({ APP_PIN: '482913', DATABASE_URL: 'postgres://x' } as NodeJS.ProcessEnv);

test('APP_PIN debe ser numérico de 4 a 12 dígitos', () => {
  assert.throws(() => authConfigFromEnv({} as NodeJS.ProcessEnv), /APP_PIN/);
  assert.throws(() => authConfigFromEnv({ APP_PIN: 'abcd' } as NodeJS.ProcessEnv), /APP_PIN/);
  assert.throws(() => authConfigFromEnv({ APP_PIN: '123' } as NodeJS.ProcessEnv), /APP_PIN/);
  assert.equal(authConfigFromEnv({ APP_PIN: ' 1234 ' } as NodeJS.ProcessEnv).pin, '1234');
});

test('PIN correcto e incorrecto', () => {
  assert.ok(pinMatches('482913', cfg));
  assert.ok(!pinMatches('482914', cfg));
  assert.ok(!pinMatches('', cfg));
});

test('Token de sesión: válido, vencido, alterado y con otro PIN', () => {
  const t = createToken(cfg, 1_000);
  assert.ok(verifyToken(t, cfg, 2_000));
  assert.ok(!verifyToken(t, cfg, 1_000 + 31 * 86_400_000), 'vence a los 30 días');
  assert.ok(!verifyToken(t.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), cfg, 2_000), 'firma alterada');
  const [v, , mac] = t.split('.');
  assert.ok(!verifyToken(`${v}.9999999999999.${mac}`, cfg, 2_000), 'vencimiento alterado');
  const other = authConfigFromEnv({ APP_PIN: '111111', DATABASE_URL: 'postgres://x' } as NodeJS.ProcessEnv);
  assert.ok(!verifyToken(t, other, 2_000), 'cambiar el PIN invalida las sesiones');
  assert.ok(!verifyToken(undefined, cfg));
});

// ---------- handler con una base falsa ----------
const calls: string[] = [];
const fakeDb: Db = {
  async query<T>(text: string): Promise<T[]> {
    calls.push(text);
    if (text.includes('from settings')) return [{ key: 'daily_goal', value: 100 }] as T[];
    return [] as T[];
  },
};
const handle = createHandler(() => fakeDb, () => cfg);
const call = (action: string, params: unknown = {}, cookie = '', ip = '1.1.1.1'): Promise<Response> =>
  handle(new Request('https://app.test/api/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, 'x-forwarded-for': ip },
    body: JSON.stringify({ action, params }),
  }));

test('Sin sesión no se puede leer ni escribir', async () => {
  const r = await call('core');
  assert.equal(r.status, 401);
  assert.equal(((await r.json()) as { error: { code: string } }).error.code, 'SIN_SESION');
  assert.equal(calls.length, 0, 'no toca la base');
});

test('Login entrega cookie HttpOnly y luego permite usar la API', async () => {
  const bad = await call('login', { pin: '000000' }, '', '2.2.2.2');
  assert.equal(bad.status, 401);
  const ok = await call('login', { pin: '482913' }, '', '2.2.2.2');
  assert.equal(ok.status, 200);
  const setCookie = ok.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Strict/); assert.match(setCookie, /Secure/);
  const cookie = setCookie.split(';')[0] ?? '';
  const s = await (await call('session', {}, cookie)).json() as { authenticated: boolean };
  assert.equal(s.authenticated, true);
  const core = await call('core', {}, cookie);
  assert.equal(core.status, 200);
  assert.deepEqual(((await core.json()) as { goals: unknown }).goals, { daily: 100, monthly: 0 });
});

test('Bloqueo tras 5 PIN incorrectos desde la misma IP', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call('login', { pin: '999999' }, '', '3.3.3.3')).status, 401);
  assert.equal((await call('login', { pin: '482913' }, '', '3.3.3.3')).status, 429, 'incluso con el PIN correcto');
  assert.equal((await call('login', { pin: '482913' }, '', '4.4.4.4')).status, 200, 'otra IP no se ve afectada');
});

test('Validación de parámetros y acciones desconocidas', async () => {
  const cookie = `ss_session=${createToken(cfg)}`;
  const r = await call('registerSale', { product: 'no-es-uuid', qty: 1, price: 1, token: 'x', seller: '', allowNegative: false }, cookie);
  assert.equal(r.status, 400);
  assert.equal(((await r.json()) as { error: { code: string } }).error.code, 'DATO_INVALIDO');
  assert.equal((await call('dropTables', {}, cookie)).status, 404);
  const g = await handle(new Request('https://app.test/api/rpc'));
  assert.equal(g.status, 405);
});

test('Errores de configuración de la base se explican claro', async () => {
  const cookie = `ss_session=${createToken(cfg)}`;
  const failing = (err: object): ((req: Request) => Promise<Response>) =>
    createHandler(() => ({ query: async () => { throw Object.assign(new Error('x'), err); } }), () => cfg);
  const ask = async (h: (req: Request) => Promise<Response>): Promise<string> => {
    const r = await h(new Request('https://app.test/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ action: 'core', params: {} }) }));
    return ((await r.json()) as { error: { code: string } }).error.code;
  };
  assert.equal(await ask(failing({ code: '42P01', message: 'relation "products_stock" does not exist' })), 'BASE_SIN_TABLAS');
  assert.equal(await ask(failing({ code: '28P01', message: 'password authentication failed' })), 'BASE_CREDENCIALES');
  assert.equal(await ask(failing({ message: 'Error connecting to database: fetch failed' })), 'BASE_CONEXION');
  assert.equal(await ask(failing({ message: 'algo raro' })), 'ERROR');
});
