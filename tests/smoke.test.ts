/* Prueba de humo en un navegador real (Chromium) contra la API y la base de verdad.
   Uso:  TEST_DATABASE_URL=postgresql://... npm run test:browser
   Recorre: PIN incorrecto/correcto, todas las pantallas, crear producto, mover stock, vender,
   venta sin stock, anular, metas y cerrar sesión. Usa un esquema temporal que borra al final. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import pg from 'pg';
import { chromium } from 'playwright';
import { authConfigFromEnv } from '../server/auth.js';
import type { Db } from '../server/db.js';
import { createHandler } from '../server/handler.js';
import { loadMigrations, runMigrations } from '../server/migrate.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) { console.error('Define TEST_DATABASE_URL para correr esta prueba.'); process.exit(1); }
pg.types.setTypeParser(1082, (v: string) => v);
const schema = `ss_smoke_${Date.now()}`;
const admin = new pg.Pool({ connectionString: url, max: 1 });
await admin.query(`create schema ${schema}`);
const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
const migrations = await loadMigrations();
{ const c = await pool.connect(); try { await runMigrations(c, migrations.filter((m) => m.version === '001'), () => undefined); } finally { c.release(); } }
const db: Db = { query: async <T>(t: string, p: unknown[] = []) => (await pool.query(t, p)).rows as T[] };
const handle = createHandler(() => db, () => authConfigFromEnv({ APP_PIN: '135790', DATABASE_URL: url } as NodeJS.ProcessEnv));

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const srv = createServer(async (req, res) => {
  const path = (req.url ?? '/').split('?')[0] ?? '/';
  if (path === '/api/rpc') {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const r = await handle(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: Buffer.concat(chunks) }));
    res.writeHead(r.status, Object.fromEntries(r.headers.entries())).end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  try {
    const f = join('public', path === '/' ? 'index.html' : path);
    res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(await readFile(f));
  } catch { res.writeHead(404).end(); }
}).listen(0);
const port = (srv.address() as { port: number }).port, base = `http://localhost:${port}/`;

let fails = 0;
const check = (c: boolean, m: string): void => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S938B) Chrome/130 Mobile Safari/537.36' });
  const page = await ctx.newPage();
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  const text = async (sel = '#view'): Promise<string> => (await page.textContent(sel)) ?? '';
  const nav = async (r: string): Promise<void> => { await page.evaluate((x) => { location.hash = x; }, r); await page.waitForTimeout(350); };

  // --- PIN ---
  await page.goto(base);
  await page.waitForSelector('#pin');
  check(!(await page.$('#view')), 'sin PIN no se muestra la app');
  await page.fill('#pin', '111111'); await page.click('#af button[type=submit]'); await page.waitForSelector('#amsg .errbox');
  check((await text('#amsg')).includes('PIN incorrecto'), 'PIN incorrecto muestra error');
  await page.fill('#pin', '135790'); await page.click('#af button[type=submit]'); await page.waitForSelector('#view h1');
  check(true, 'PIN correcto entra a la app');

  // --- todas las pantallas ---
  for (const r of ['inicio', 'inventario', 'vender', 'catalogo', 'diarias', 'mensuales', 'metas', 'historial', 'reportes', 'config']) {
    await nav(r);
    const h = await page.textContent('#view h1'), bad = await page.$('#view > .errbox');
    check(!!h && !bad, `pantalla ${r}: "${h}"${bad ? ' CON ERROR: ' + (await bad.textContent()) : ''}`);
  }
  check(!(await page.$('a[href="#usuarios"]')), 'ya no existe la sección Usuarios');

  // --- catálogo de Falabella: precios CMR/internet/normal y enlace directo ---
  { const c = await pool.connect(); try { await runMigrations(c, migrations, () => undefined); } finally { c.release(); } }
  await page.reload(); await page.waitForSelector('#view h1');
  await nav('catalogo');
  check((await text()).includes('42 televisores · 10 de audio'), 'catálogo cuenta TV y audio');
  check((await page.$$eval('.group h2 em', (els) => els.map((e) => e.textContent))).includes('Audio'), 'el audio va en su propio grupo');
  const link = await page.getAttribute('.pcard[data-id] ~ a.flink', 'href');
  check(!!link && link.startsWith('https://www.falabella.com/falabella-cl/product/'), `tarjeta con enlace a Falabella (${link})`);
  check((await page.getAttribute('.pcard[data-id] ~ a.flink', 'target')) === '_blank', 'el enlace abre en otra pestaña');
  await page.fill('#cat-q', '80758963'); await page.waitForTimeout(200);
  const card = await text('#catlist');
  check(card.includes('CMR') && card.includes('849.990') && card.includes('869.990') && card.includes('1.599.990'), 'tarjeta muestra precio CMR, internet y normal');
  await page.click('.pcard'); await page.waitForSelector('dialog[open]');
  const dlg = await text('dialog[open]');
  check(dlg.includes('Precio CMR') && dlg.includes('Oferta válida hasta el 15/12/2026') && dlg.includes('Vendido por Falabella'), 'ficha muestra precios, vigencia y vendedor');
  check((await page.getAttribute('dialog[open] a[href*="falabella.com"]', 'href')) === 'https://www.falabella.com/falabella-cl/product/80758963', 'ficha con enlace directo al modelo');
  await page.click('dialog[open] [data-close]'); await page.fill('#cat-q', '');
  await nav('vender'); await page.fill('#sq', '80758963'); await page.press('#sq', 'Enter'); await page.waitForSelector('#sp');
  check((await page.inputValue('#sp')) === '869.990', 'la venta parte con el precio internet');
  await page.click('[data-price="849990"]');
  check((await page.inputValue('#sp')) === '849.990', 'un toque cambia al precio CMR');
  await page.click('#scancel');
  await nav('inventario');
  check((await page.$$('#invlist a.flink')).length === 52, 'inventario con enlace a Falabella en cada modelo');

  // --- crear producto desde la UI ---
  await nav('catalogo'); await page.click('#np'); await page.waitForSelector('#pf');
  await page.fill('[name=short_code]', 'TEST001'); await page.fill('[name=upc]', '036000291452'); await page.fill('[name=name]', 'TV de prueba 55 QLED');
  await page.fill('[name=model]', 'QN55TEST'); await page.fill('[name=technology]', 'QLED'); await page.fill('[name=inches]', '55');
  await page.fill('[name=price]', '799990'); await page.fill('[name=stock0]', '3');
  await page.click('#pf button[type=submit]'); await page.waitForTimeout(700);
  check((await text()).includes('TEST001') && (await text()).includes('55"'), 'producto creado y agrupado por pulgadas');
  await page.click('#np'); await page.waitForSelector('#pf');
  await page.fill('[name=short_code]', 'TEST002'); await page.fill('[name=model]', 'QN65TEST'); await page.fill('[name=inches]', '65');
  await page.click('#pf button[type=submit]'); await page.waitForTimeout(700);
  await page.click('#np'); await page.waitForSelector('#pf');
  await page.fill('[name=short_code]', 'test001'); await page.click('#pf button[type=submit]'); await page.waitForTimeout(600);
  check((await page.textContent('#toasts')) ?.includes('código corto') ?? false, 'código corto duplicado muestra aviso claro');
  await page.click('dialog[open] [data-close]');

  // --- vender ---
  await nav('vender'); await page.fill('#sq', '0036000291452'); await page.press('#sq', 'Enter'); await page.waitForSelector('#sp');
  check((await text('#spanel')).includes('TEST001'), 'buscar por EAN-13 equivalente encuentra el UPC-A');
  check(!!(await page.$('#spanel .bc svg')), 'muestra el código de barras');
  await page.fill('#sp', '749990'); await page.fill('#sqty', '2'); await page.fill('#sseller', 'Brandon');
  await page.click('#sgo'); await page.waitForSelector('.okbox');
  check((await text('#spanel')).includes('1.499.980'), 'total 2 × 749.990 = $1.499.980');
  check((await text('#spanel')).includes('Stock restante: 1'), 'stock descontado 3 → 1');
  check((await page.evaluate(() => localStorage.getItem('ss_seller'))) === 'Brandon', 'recuerda el vendedor en el dispositivo');

  // --- venta sin stock pide confirmación ---
  await page.click('#snew'); await page.waitForSelector('#sq');
  await page.fill('#sq', 'TEST002'); await page.press('#sq', 'Enter'); await page.waitForSelector('#sp');
  await page.fill('#sp', '1400000'); await page.click('#sgo'); await page.waitForSelector('dialog[open]');
  check((await text('dialog[open]')).includes('stock disponible 0'), 'sin stock: pide confirmar la excepción');
  await page.click('dialog[open] #ok'); await page.waitForSelector('.okbox');
  check(true, 'venta con excepción registrada');

  // --- diarias, anular ---
  await nav('diarias');
  check((await text()).includes('2.899.980'), 'ventas diarias suman 1.499.980 + 1.400.000');
  check((await text()).includes('Excepción stock') && (await text()).includes('Brandon'), 'tabla muestra excepción y vendedor');
  await page.click('[data-void]'); await page.waitForSelector('#pv'); await page.fill('#pv', 'prueba de anulación'); await page.click('dialog[open] #ok');
  await page.waitForTimeout(800);
  check((await text()).includes('Anulada'), 'venta anulada');

  // --- metas ---
  await nav('metas'); await page.fill('[name=d]', '2000000'); await page.fill('[name=m]', '30000000'); await page.click('#gf button'); await page.waitForTimeout(700);
  await nav('diarias');
  check((await text()).includes('Meta diaria $2.000.000'), 'meta diaria guardada');

  // --- inventario, historial, reportes ---
  await nav('inventario');
  check((await text()).includes('Sin stock') || (await text()).includes('Stock bajo'), 'inventario muestra alertas');
  await nav('historial'); await page.click('[data-t=stock]'); await page.waitForTimeout(500);
  check((await text('#hbody')).includes('Stock inicial') && (await text('#hbody')).includes('Anulación de venta'), 'historial de movimientos');
  await page.click('[data-t=audit]'); await page.waitForTimeout(500);
  check((await text('#hbody')).includes('venta anulada'), 'auditoría');
  await nav('reportes'); await page.waitForTimeout(500);
  check((await text('#rbody')).includes('Detalle (2)') || (await text('#rbody')).includes('Detalle (1)'), 'reporte de ventas');
  const dl = page.waitForEvent('download'); await page.click('#csv'); const file = await dl;
  check(file.suggestedFilename().endsWith('.csv'), 'exporta CSV');

  // Los 401/400/409 esperados (PIN malo, duplicado, sin stock) aparecen como "Failed to load resource".
  const real = errs.filter((e) => !/Failed to load resource/.test(e));
  check(real.length === 0, `sin errores de JavaScript${real.length ? ': ' + real.join(' | ') : ''}`);
  await nav('inicio'); await page.waitForTimeout(400);
  await page.screenshot({ path: process.env.SHOT ?? '/tmp/ss-mobile.png' });

  // --- escritorio + cerrar sesión ---
  const dctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, storageState: await ctx.storageState() });
  const dp = await dctx.newPage(); await dp.goto(base); await dp.waitForSelector('#view h1'); await dp.waitForTimeout(500);
  check(true, 'la sesión (cookie) sirve en otra pestaña');
  await dp.screenshot({ path: process.env.SHOT2 ?? '/tmp/ss-desktop.png' });
  await dp.click('#lo1'); await dp.waitForSelector('#pin');
  await dp.reload(); await dp.waitForSelector('#pin');
  check(true, 'cerrar sesión vuelve a pedir el PIN (también tras recargar)');
} finally {
  await browser.close(); srv.close(); await pool.end();
  await admin.query(`drop schema ${schema} cascade`); await admin.end();
}
console.log(fails ? `\n${fails} FALLAS` : '\nTODO OK');
process.exit(fails ? 1 : 0);
