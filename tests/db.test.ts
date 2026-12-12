/* Pruebas de punta a punta: API (server/handler.ts) + reglas SQL (db/schema.sql) sobre un PostgreSQL real.
   Uso:  TEST_DATABASE_URL=postgresql://... npm run test:db
   Crea un esquema temporal, corre todo ahí y lo borra al final (no toca tus tablas reales).
   Con Neon, usa una rama de pruebas y la conexión SIN pooler (sin "-pooler" en el host). */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { authConfigFromEnv, createToken } from '../server/auth.js';
import type { Db } from '../server/db.js';
import { createHandler } from '../server/handler.js';
import { loadMigrations, runMigrations } from '../server/migrate.js';
import type { Action, Params, Product, Result, Sale, StockMovement } from '../src/shared/types.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) { console.error('Define TEST_DATABASE_URL para correr estas pruebas.'); process.exit(1); }

pg.types.setTypeParser(1082, (v: string) => v);
const schema = `ss_test_${Date.now()}`;
const admin = new pg.Pool({ connectionString: url, max: 1 });
const pool = new pg.Pool({ connectionString: url, max: 15, options: `-c search_path=${schema},public` });
const db: Db = { query: async <T>(t: string, p: unknown[] = []) => (await pool.query(t, p)).rows as T[] };
const cfg = authConfigFromEnv({ APP_PIN: '2468', DATABASE_URL: url } as NodeJS.ProcessEnv);
const handle = createHandler(() => db, () => cfg);
const cookie = `ss_session=${createToken(cfg)}`;

class Fail extends Error { constructor(public code: string, message: string) { super(message); } }
async function rpc<A extends Action>(action: A, params: Params<A>): Promise<Result<A>> {
  const r = await handle(new Request('https://t/api/rpc', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ action, params }),
  }));
  const body = await r.json() as Result<A> | { error: { code: string; message: string } };
  if (typeof body === 'object' && body && 'error' in body) throw new Fail(body.error.code, body.error.message);
  return body as Result<A>;
}
const rejects = async (p: Promise<unknown>, code: string): Promise<void> => {
  await assert.rejects(p, (e: unknown) => e instanceof Fail && e.code === code, `se esperaba ${code}`);
};
const stockOf = async (id: string): Promise<number> => (await rpc('core', {})).products.find((p) => p.id === id)?.stock ?? NaN;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
const tok = (): string => crypto.randomUUID();

const base = {
  name: 'TV de prueba', model: 'QN55TEST', technology: 'QLED', low_stock_threshold: 2, needs_review: false, review_note: '',
  category: 'tv' as const, cmr_price: null, normal_price: null, offer_until: null, falabella_url: null, seller: '', prices_checked_at: null,
};
let p1 = '', p2 = '';

before(async () => {
  await admin.query(`create schema ${schema}`);
  const c = await pool.connect();
  try {
    // Todo menos el catálogo de Falabella (002), que se prueba más abajo.
    const r = await runMigrations(c, (await loadMigrations()).filter((m) => m.version !== '002'), () => undefined);
    assert.ok(r.applied.includes('001_esquema_base') && !r.applied.includes('002_catalogo_falabella'));
  } finally { c.release(); }
});
after(async () => {
  await pool.end();
  await admin.query(`drop schema ${schema} cascade`);
  await admin.end();
});

test('Productos: crear con stock inicial, duplicados y UPC inválido', async () => {
  p1 = (await rpc('createProduct', { product: { ...base, short_code: 'TEST001', upc: '036000291452', inches: 55, price: 799990 }, initialStock: 3 })).id;
  p2 = (await rpc('createProduct', { product: { ...base, short_code: 'TEST002', model: 'QN65TEST', upc: '4006381333931', inches: 65, price: 1499990 } })).id;
  assert.equal(await stockOf(p1), 3);
  assert.equal(await stockOf(p2), 0);
  await rejects(rpc('createProduct', { product: { ...base, short_code: 'test001 ', upc: null, inches: 55, price: 1 } }), 'DUPLICADO');
  await rejects(rpc('createProduct', { product: { ...base, short_code: 'X', upc: '036000291452', inches: 55, price: 1 } }), 'DUPLICADO');
  await rejects(rpc('createProduct', { product: { ...base, short_code: 'X', upc: '123', inches: 55, price: 1 } }), 'DATO_INVALIDO');
});

test('Movimientos de stock manuales', async () => {
  await rejects(rpc('adjustStock', { product: p1, kind: 'inicial', qty: 5, note: '' }), 'STOCK_INICIAL_EXISTE');
  await rpc('adjustStock', { product: p1, kind: 'entrada', qty: 2, note: 'llegó pedido' });
  assert.equal(await stockOf(p1), 5);
  await rpc('adjustStock', { product: p1, kind: 'salida', qty: 1, note: 'merma' });
  assert.equal(await stockOf(p1), 4);
  await rejects(rpc('adjustStock', { product: p1, kind: 'salida', qty: 99, note: '' }), 'STOCK_INSUFICIENTE');
});

test('Venta: descuenta stock, precio libre, no duplica y guarda el vendedor', async () => {
  const t = tok();
  const s = await rpc('registerSale', { product: p1, qty: 1, price: 749990, token: t, seller: 'Brandon', allowNegative: false, saleType: 'boleta' });
  assert.equal(s.total, 749990); assert.equal(s.duplicate, false); assert.equal(s.seller_name, 'Brandon'); assert.equal(s.sale_date, today);
  assert.equal(await stockOf(p1), 3);
  const again = await rpc('registerSale', { product: p1, qty: 1, price: 749990, token: t, seller: 'Brandon', allowNegative: false, saleType: 'boleta' });
  assert.equal(again.duplicate, true, 'doble toque no duplica');
  assert.equal(await stockOf(p1), 3);
  const core = await rpc('core', {});
  assert.equal(core.products.find((p) => p.id === p1)?.price, 799990, 'precio de catálogo no cambia');
  assert.deepEqual(core.sellers, ['Brandon']);
  await rejects(rpc('registerSale', { product: p1, qty: 1, price: 0, token: tok(), seller: '', allowNegative: false, saleType: 'boleta' }), 'DATO_INVALIDO');
  await rejects(rpc('registerSale', { product: p1, qty: 0, price: 100, token: tok(), seller: '', allowNegative: false, saleType: 'boleta' }), 'DATO_INVALIDO');
});

test('12 ventas simultáneas sobre 3 unidades: se aprueban exactamente 3', async () => {
  const id = (await rpc('createProduct', { product: { ...base, short_code: 'CONC', upc: null, inches: 50, price: 100 }, initialStock: 3 })).id;
  const results = await Promise.allSettled(Array.from({ length: 12 }, () =>
    rpc('registerSale', { product: id, qty: 1, price: 100, token: tok(), seller: '', allowNegative: false, saleType: 'boleta' })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => (r.reason as Fail).code === 'STOCK_INSUFICIENTE'));
  assert.equal(await stockOf(id), 0);
  await rpc('deleteProduct', { id });
});

test('Venta sin stock: se rechaza salvo que se confirme la excepción', async () => {
  await rejects(rpc('registerSale', { product: p1, qty: 50, price: 700000, token: tok(), seller: '', allowNegative: false, saleType: 'boleta' }), 'STOCK_INSUFICIENTE');
  const t = tok();
  const s = await rpc('registerSale', { product: p1, qty: 50, price: 700000, token: t, seller: 'Vania', allowNegative: true, saleType: 'boleta' });
  assert.equal(s.stock_override, true);
  assert.equal(await stockOf(p1), 3 - 50);
  const v = await rpc('voidSale', { id: s.id, reason: 'error de digitación' });
  assert.equal(v.status, 'anulada');
  assert.equal(await stockOf(p1), 3, 'anular devuelve el stock');
  await rejects(rpc('voidSale', { id: s.id, reason: 'otra vez' }), 'YA_ANULADA');
  await rejects(rpc('voidSale', { id: s.id, reason: 'x' }), 'DATO_INVALIDO');
});

test('Estadísticas, filtros de ventas e historial', async () => {
  const st = await rpc('stats', { from: today, to: today });
  assert.equal(st.days.length, 1);
  assert.deepEqual(st.days[0], { day: today, ops: 4, units: 4, total: 749990 + 300 }, 'las anuladas no suman');
  assert.equal(st.models[0]?.short_code, 'TEST001');
  const all: Sale[] = await rpc('sales', { from: today, to: today });
  assert.equal(all.length, 5);
  assert.equal((await rpc('sales', { from: today, to: today, status: 'activa' })).length, 4);
  assert.equal((await rpc('sales', { from: today, to: today, seller: 'Vania' })).length, 1);
  assert.equal((await rpc('sales', { from: today, to: today, product: p1 })).length, 2);
  const one = await rpc('sale', { id: all[0]?.id ?? '' });
  assert.equal(typeof one.unit_price, 'number');
  const mv: StockMovement[] = await rpc('movements', { from: today, to: today, product: p1 });
  assert.deepEqual(mv.map((m) => m.kind).sort(), ['anulacion_venta', 'entrada', 'inicial', 'salida', 'venta', 'venta'].sort());
  assert.equal(mv[0]?.short_code, 'TEST001');
  const audit = await rpc('audit', { from: today, to: today });
  assert.ok(audit.length >= 10);
  assert.ok(audit.some((a) => a.action === 'venta_anulada'));
});

test('Producto con precios de Falabella: guarda CMR, normal, oferta y enlace', async () => {
  const product = { ...base, short_code: 'FAL1', upc: null, inches: null, price: 249990, category: 'audio' as const, technology: 'Soundbar',
    cmr_price: 239990, normal_price: 499990, offer_until: '2026-12-14', falabella_url: 'https://www.falabella.com/falabella-cl/product/80746918',
    seller: 'Falabella', prices_checked_at: '2026-12-12' };
  const { id } = await rpc('createProduct', { product });
  const p = (await rpc('core', {})).products.find((x) => x.id === id) as Product;
  assert.equal(p.cmr_price, 239990); assert.equal(p.normal_price, 499990); assert.equal(p.offer_until, '2026-12-14');
  assert.equal(p.falabella_url, product.falabella_url); assert.equal(p.category, 'audio'); assert.equal(p.prices_checked_at, '2026-12-12');
  await rejects(rpc('updateProduct', { id, product: { ...product, falabella_url: 'https://otro-sitio.cl/x' } }), 'DATO_INVALIDO');
  await rejects(rpc('updateProduct', { id, product: { ...product, cmr_price: 0 } }), 'DATO_INVALIDO');
  await rpc('deleteProduct', { id });
});

test('Migraciones: aplican solo las pendientes, una vez, y la 002 carga los 52 modelos', async () => {
  const all = await loadMigrations();
  assert.ok(all.length >= 2);
  const c = await pool.connect();
  try {
    const r1 = await runMigrations(c, all, () => undefined);
    assert.deepEqual(r1.applied, ['002_catalogo_falabella'], 'solo aplica la que faltaba');
    await rpc('adjustStock', { product: (await rpc('core', {})).products.find((p) => p.short_code === '80758957')?.id ?? '', kind: 'inicial', qty: 4, note: '' });
    const r2 = await runMigrations(c, all, () => undefined);
    assert.equal(r2.applied.length, 0, 'segunda vez no hace nada');
    assert.equal(r2.skipped, all.length);
    // Si alguien edita una migración ya aplicada, se avisa y no se vuelve a ejecutar.
    const edited = all.map((m) => (m.version === '002' ? { ...m, checksum: 'otro' } : m));
    const r3 = await runMigrations(c, edited, () => undefined);
    assert.deepEqual(r3.changed, ['002_catalogo_falabella']);
    // Una migración con error no deja nada a medias.
    const bad = { version: '999', name: 'rota', checksum: 'x', sql: `alter table products add column temp_x int; select 1/0;` };
    await assert.rejects(runMigrations(c, [...all, bad], () => undefined), /999_rota/);
    const col = await c.query(`select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'products' and column_name = 'temp_x'`);
    assert.equal(col.rows.length, 0, 'rollback completo');
    const reg = await c.query(`select 1 from schema_migrations where version = '999'`);
    assert.equal(reg.rows.length, 0);
  } finally { c.release(); }
  const ps = (await rpc('core', {})).products.filter((p) => p.prices_checked_at === '2026-12-12' && p.short_code !== 'FAL1');
  assert.equal(ps.length, 52);
  assert.equal(ps.filter((p) => p.category === 'audio').length, 10);
  assert.ok(ps.every((p) => p.falabella_url === `https://www.falabella.com/falabella-cl/product/${p.short_code}`));
  assert.ok(ps.every((p) => p.seller === 'Falabella' || p.seller === 'Samsung'));
  assert.equal(ps.find((p) => p.short_code === '80758957')?.stock, 4, 'migrar de nuevo no borra el stock');
  const oled = ps.find((p) => p.short_code === '80758963');
  assert.deepEqual([oled?.cmr_price, oled?.price, oled?.normal_price, oled?.inches], [849990, 869990, 1599990, 55]);
});

test('Metas', async () => {
  await rpc('setGoals', { daily: 2_000_000, monthly: 30_000_000 });
  assert.deepEqual((await rpc('core', {})).goals, { daily: 2_000_000, monthly: 30_000_000 });
  await rejects(rpc('setGoals', { daily: -1, monthly: 0 }), 'DATO_INVALIDO');
});

test('Editar y eliminar producto conserva el historial', async () => {
  await rpc('updateProduct', { id: p2, product: { ...base, short_code: 'TEST002', model: 'QN65NEW', upc: '4006381333931', inches: 65, price: 1399990 } });
  let core = await rpc('core', {});
  const p = core.products.find((x) => x.id === p2) as Product;
  assert.equal(p.model, 'QN65NEW'); assert.equal(p.price, 1399990);
  await rpc('deleteProduct', { id: p1 });
  core = await rpc('core', {});
  assert.ok(!core.products.some((x) => x.id === p1), 'ya no aparece en el catálogo');
  assert.equal((await rpc('sales', { from: today, to: today, product: p1 })).length, 2, 'sus ventas siguen');
  await rejects(rpc('registerSale', { product: p1, qty: 1, price: 1, token: tok(), seller: '', allowNegative: false, saleType: 'boleta' }), 'PRODUCTO_NO_ENCONTRADO');
  await rejects(rpc('deleteProduct', { id: p1 }), 'NO_ENCONTRADO');
  // Al eliminarlo se libera el código corto y el UPC para un producto nuevo
  await rpc('createProduct', { product: { ...base, short_code: 'TEST001', upc: '036000291452', inches: 55, price: 1 } });
});

test('Tipos de venta: solo Boleta descuenta stock; anular devuelve solo si descontó', async () => {
  const id = (await rpc('createProduct', { product: { ...base, short_code: 'TIPOS', upc: null, inches: 50, price: 100 }, initialStock: 2 })).id;
  const sell = (saleType: 'boleta' | 'f12' | 'kiosco', qty = 1) =>
    rpc('registerSale', { product: id, qty, price: 100, token: tok(), seller: '', allowNegative: false, saleType });
  const f12 = await sell('f12', 5); // más que el stock: F12 no lo revisa
  assert.equal(f12.sale_type, 'f12'); assert.equal(f12.stock_override, false);
  await sell('kiosco', 3);
  assert.equal(await stockOf(id), 2, 'F12 y Kiosco no tocan el stock');
  await sell('boleta');
  assert.equal(await stockOf(id), 1);
  await rejects(sell('boleta', 5), 'STOCK_INSUFICIENTE');
  await rpc('voidSale', { id: f12.id, reason: 'prueba f12' });
  assert.equal(await stockOf(id), 1, 'anular F12 no suma stock');
  const st = await rpc('stats', { from: today, to: today });
  const k = st.types.find((t) => t.sale_type === 'kiosco');
  assert.ok(k && k.units >= 3);
  assert.equal((await rpc('sales', { from: today, to: today, saleType: 'kiosco', product: id })).length, 1);
  const bad = await handle(new Request('https://t/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ action: 'registerSale', params: { product: id, qty: 1, price: 1, token: tok(), seller: '', allowNegative: false, saleType: 'efectivo' } }) }));
  assert.equal(bad.status, 400);
  // La versión anterior de la función (sin tipo) sigue funcionando y registra Boleta.
  const old = await pool.query(`select register_sale($1, 1, 100, gen_random_uuid(), '', false) as r`, [id]);
  assert.equal(old.rows[0].r.sale_type, 'boleta');
  assert.equal(await stockOf(id), 0);
  await rpc('deleteProduct', { id });
});

test('Pantalla Stock: guardar varios cambios, todo o nada y sin pisar otro dispositivo', async () => {
  const a = (await rpc('createProduct', { product: { ...base, short_code: 'SA', upc: null, inches: 50, price: 1 } })).id;
  const b = (await rpc('createProduct', { product: { ...base, short_code: 'SB', upc: null, inches: 50, price: 1 }, initialStock: 4 })).id;
  const r = await rpc('setStocks', { items: [{ product: a, expected: 0, target: 3 }, { product: b, expected: 4, target: 1 }], note: 'conteo' });
  assert.equal(r.changed, 2);
  assert.equal(await stockOf(a), 3); assert.equal(await stockOf(b), 1);
  const mv = await rpc('movements', { from: today, to: today, product: a });
  assert.equal(mv[0]?.kind, 'inicial', 'el primer stock de un modelo queda como stock inicial');
  assert.equal((await rpc('setStocks', { items: [{ product: a, expected: 3, target: 5 }], note: '' })).changed, 1);
  assert.equal((await rpc('movements', { from: today, to: today, product: a }))[0]?.kind, 'entrada');
  await rejects(rpc('setStocks', { items: [{ product: a, expected: 5, target: 0 }, { product: b, expected: 99, target: 2 }], note: '' }), 'CAMBIO_CONCURRENTE');
  assert.equal(await stockOf(a), 5, 'si uno falla, no se guarda ninguno');
  await rejects(rpc('setStocks', { items: [{ product: a, expected: 5, target: -1 }], note: '' }), 'DATO_INVALIDO');
  await rejects(rpc('setStocks', { items: [], note: '' }), 'DATO_INVALIDO');
  await rpc('deleteProduct', { id: a }); await rpc('deleteProduct', { id: b });
});
