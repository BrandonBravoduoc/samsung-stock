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
{ const c = await pool.connect(); try { await runMigrations(c, migrations.filter((m) => m.version !== '002'), () => undefined); } finally { c.release(); } }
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
  /** En "Registrar venta": abre la búsqueda por código y busca. */
  const search = async (code: string): Promise<void> => {
    if (!(await page.$eval('#sres', (el) => (el.closest('details') as HTMLDetailsElement).open))) await page.click('details summary');
    await page.fill('#sq', code); await page.press('#sq', 'Enter'); await page.waitForSelector('#sp');
  };
  const pickType = async (t: string): Promise<void> => { await page.click(`#stype [data-type="${t}"]`); await page.waitForTimeout(100); };
  const stockOf = async (code: string): Promise<number> => page.evaluate(async (c) => {
    const r = await fetch('/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'core', params: {} }) });
    return ((await r.json()) as { products: { short_code: string; stock: number }[] }).products.find((p) => p.short_code === c)?.stock ?? NaN;
  }, code);

  // --- PIN ---
  await page.goto(base);
  await page.waitForSelector('#pin');
  check(!(await page.$('#view')), 'sin PIN no se muestra la app');
  await page.fill('#pin', '111111'); await page.click('#af button[type=submit]'); await page.waitForSelector('#amsg .errbox');
  check((await text('#amsg')).includes('PIN incorrecto'), 'PIN incorrecto muestra error');
  await page.fill('#pin', '135790'); await page.click('#af button[type=submit]'); await page.waitForSelector('#view h1');
  check(true, 'PIN correcto entra a la app');

  // --- todas las pantallas ---
  for (const r of ['inicio', 'stock', 'vender', 'diarias', 'mensuales', 'metas', 'historial', 'reportes', 'config']) {
    await nav(r);
    const h = await page.textContent('#view h1'), bad = await page.$('#view > .errbox');
    check(!!h && !bad, `pantalla ${r}: "${h}"${bad ? ' CON ERROR: ' + (await bad.textContent()) : ''}`);
  }
  check(!(await page.$('a[href="#usuarios"]')), 'ya no existe la sección Usuarios');

  // --- catálogo de Falabella: precios CMR/internet/normal y enlace directo ---
  { const c = await pool.connect(); try { await runMigrations(c, migrations, () => undefined); } finally { c.release(); } }
  await page.reload(); await page.waitForSelector('#view h1');
  await nav('stock');
  check((await text()).includes('42 televisores · 10 de audio'), 'Stock cuenta TV y audio');
  check((await page.$$eval('.s-gh span:first-child', (els) => els.map((e) => e.textContent))).includes('Audio'), 'el audio va en su propio grupo');
  check((await page.$$('#slist .s-card')).length === 52, 'una tarjeta por modelo');
  const link = await page.getAttribute('.s-card .s-pr a', 'href');
  check(!!link && link.startsWith('https://www.falabella.com/falabella-cl/product/'), `tarjeta con enlace a Falabella (${link})`);
  check((await page.getAttribute('.s-card .s-pr a', 'target')) === '_blank', 'el enlace abre en otra pestaña');
  check((await page.$$('#slist .s-pr a')).length === 52, 'cada modelo con enlace a Falabella');
  await page.fill('#sqs', '80758963'); await page.waitForTimeout(200);
  const card = await text('#slist');
  check((await page.$$('#slist .s-card')).length === 1 && card.includes('CMR') && card.includes('849.990') && card.includes('869.990') && card.includes('1.599.990'), 'buscar por código; tarjeta con precio CMR, internet y normal');
  await page.click('.s-card [data-a="ficha"]'); await page.waitForSelector('dialog[open]');
  const dlg = await text('dialog[open]');
  check(dlg.includes('Precio CMR') && dlg.includes('Oferta válida hasta el 15/12/2026') && dlg.includes('Vendido por Falabella'), 'ficha muestra precios, vigencia y vendedor');
  check((await page.getAttribute('dialog[open] a[href*="falabella.com"]', 'href')) === 'https://www.falabella.com/falabella-cl/product/80758963', 'ficha con enlace directo al modelo');
  await page.click('dialog[open] [data-close]'); await page.fill('#sqs', '');
  await page.click('.s-chip[data-f="audio"]'); await page.waitForTimeout(150);
  check((await page.$$('#slist .s-card')).length === 10, 'filtro Audio');
  await page.click('.s-chip[data-f="todos"]');

  // --- cambiar stock con − / + y guardar ---
  await page.fill('#sqs', '80758963'); await page.waitForTimeout(150);
  await page.click('.s-card [data-a="inc"]'); await page.click('.s-card [data-a="inc"]'); await page.click('.s-card [data-a="inc"]'); await page.click('.s-card [data-a="dec"]');
  check((await page.inputValue('.s-card [data-a="set"]')) === '2' && (await text('.s-card')).includes('antes 0'), 'el contador cambia el número y muestra el valor anterior');
  check((await page.isVisible('#ssave')) && (await text('#spend')) === '1 cambio sin guardar', 'aparece la barra para guardar');
  await page.fill('#sqs', '80579297'); await page.waitForTimeout(150);
  await page.fill('.s-card [data-a="set"]', '5'); await page.press('.s-card [data-a="set"]', 'Tab');
  check((await text('#spend')) === '2 cambios sin guardar', 'escribir el número también cuenta como cambio');
  await page.fill('#snote', 'Conteo de prueba'); await page.click('#ssv'); await page.waitForTimeout(800);
  check(!(await page.isVisible('#ssave')) && (await stockOf('80758963')) === 2 && (await stockOf('80579297')) === 5, 'guardar aplica los dos cambios en la base');
  // otro dispositivo cambia el mismo modelo mientras este edita: no se pisa
  await page.click('.s-card [data-a="inc"]');
  await pool.query(`select set_stocks(jsonb_build_array(jsonb_build_object('product', (select id from products where short_code = '80579297'), 'expected', 5, 'target', 9)), 'otro teléfono')`);
  await page.click('#ssv'); await page.waitForTimeout(800);
  check(((await page.textContent('#toasts')) ?? '').includes('cambió en otro dispositivo') && (await stockOf('80579297')) === 9, 'si otro teléfono cambió el modelo, avisa y no lo pisa');
  await page.click('#sdis'); await page.fill('#sqs', '');
  await nav('vender'); await search('80758963');
  check((await page.inputValue('#sp')) === '869.990', 'la venta parte con el precio internet');
  await page.click('[data-price="849990"]');
  check((await page.inputValue('#sp')) === '849.990', 'un toque cambia al precio CMR');
  await page.click('#scancel');

  // --- crear producto desde la UI ---
  await nav('stock'); await page.click('#np'); await page.waitForSelector('#pf');
  await page.fill('[name=short_code]', 'TEST001'); await page.fill('[name=upc]', '036000291452'); await page.fill('[name=name]', 'TV de prueba 55 QLED');
  await page.fill('[name=model]', 'QN55TEST'); await page.fill('[name=technology]', 'QLED'); await page.fill('[name=inches]', '55');
  await page.fill('[name=price]', '799990'); await page.fill('[name=stock0]', '3');
  await page.click('#pf button[type=submit]'); await page.waitForTimeout(700);
  check((await text()).includes('TV de prueba 55 QLED') && (await text()).includes('55 pulgadas'), 'producto creado y agrupado por pulgadas');
  await page.click('#np'); await page.waitForSelector('#pf');
  await page.fill('[name=short_code]', 'TEST002'); await page.fill('[name=model]', 'QN65TEST'); await page.fill('[name=inches]', '65');
  await page.click('#pf button[type=submit]'); await page.waitForTimeout(700);
  await page.click('#np'); await page.waitForSelector('#pf');
  await page.fill('[name=short_code]', 'test001'); await page.click('#pf button[type=submit]'); await page.waitForTimeout(600);
  check((await page.textContent('#toasts')) ?.includes('código corto') ?? false, 'código corto duplicado muestra aviso claro');
  await page.click('dialog[open] [data-close]');

  // --- vender: Boleta eligiendo el modelo en el desplegable ---
  await nav('vender');
  check((await page.getAttribute('#stype [data-type="boleta"]', 'aria-pressed')) === 'true', 'Boleta viene elegida por defecto');
  const groups = await page.$$eval('#smodel optgroup', (gs) => gs.map((g) => (g as HTMLOptGroupElement).label));
  check(groups[0]?.startsWith('Con stock en tienda') === true && groups[1]?.startsWith('Sin stock en tienda') === true, `desplegable separa con y sin stock (${groups.join(' / ')})`);
  const t1 = await page.$eval('#smodel', (sel) => [...(sel as HTMLSelectElement).options].find((o) => o.textContent?.includes('3 en stock'))?.value ?? '');
  check(!!t1, 'el desplegable muestra las unidades en stock');
  await page.selectOption('#smodel', t1); await page.waitForSelector('#sp');
  check((await text('#spanel')).includes('TEST001'), 'elegir en el desplegable selecciona el modelo');
  check(!!(await page.$('#spanel .bc svg')), 'muestra el código de barras');
  await page.fill('#sp', '749990'); await page.fill('#sqty', '2'); await page.fill('#sseller', 'Brandon');
  check((await page.textContent('#sgo'))?.includes('Boleta') === true, 'el botón dice el tipo de venta');
  await page.click('#sgo'); await page.waitForSelector('.okbox');
  check((await text('#spanel')).includes('1.499.980'), 'total 2 × 749.990 = $1.499.980');
  check((await text('#spanel')).includes('Stock restante en tienda: 1'), 'Boleta descuenta stock 3 → 1');
  check((await page.evaluate(() => localStorage.getItem('ss_seller'))) === 'Brandon', 'recuerda el vendedor en el dispositivo');

  // --- F12 y Kiosco no descuentan stock ---
  await page.click('#snew'); await page.waitForSelector('#smodel');
  await pickType('f12'); await search('0036000291452');
  check((await text('#spanel')).includes('no descuenta stock'), 'F12 avisa que no descuenta stock');
  await page.fill('#sp', '749990'); await page.click('#sgo'); await page.waitForSelector('.okbox');
  check((await text('#spanel')).includes('Stock de tienda sin cambios') && (await stockOf('TEST001')) === 1, 'F12 registrada y el stock sigue en 1');
  check((await page.evaluate(() => localStorage.getItem('ss_sale_type'))) === 'f12', 'recuerda el último tipo usado');
  await page.click('#snew'); await page.waitForSelector('#smodel');
  await pickType('kiosco'); await search('TEST002');
  await page.fill('#sp', '1400000'); await page.click('#sgo'); await page.waitForSelector('.okbox');
  check(!(await page.$('dialog[open]')) && (await stockOf('TEST002')) === 0, 'Kiosco sin stock se registra sin pedir excepción y no mueve stock');

  // --- Boleta sin stock pide confirmación ---
  await page.click('#snew'); await page.waitForSelector('#smodel');
  await pickType('boleta'); await search('TEST002');
  await page.fill('#sp', '1400000'); await page.click('#sgo'); await page.waitForSelector('dialog[open]');
  check((await text('dialog[open]')).includes('stock disponible 0'), 'Boleta sin stock: pide confirmar la excepción');
  await page.click('dialog[open] #ok'); await page.waitForSelector('.okbox');
  check((await stockOf('TEST002')) === -1, 'Boleta con excepción deja el stock en -1');

  // --- diarias, anular ---
  await nav('diarias');
  check((await text()).includes('5.049.970'), 'ventas diarias suman los tres tipos: 1.499.980 + 749.990 + 1.400.000 + 1.400.000');
  const types = await text('.typecard.type-boleta') + '|' + await text('.typecard.type-f12') + '|' + await text('.typecard.type-kiosco');
  check(types.includes('2.899.980') && types.includes('749.990') && types.includes('1.400.000'), 'resumen por tipo: Boleta, F12 y Kiosco');
  check((await text()).includes('Excepción stock') && (await text()).includes('Brandon'), 'tabla muestra excepción y vendedor');
  check((await page.$$('#view .tbl .chip.type-f12')).length === 1 && (await page.$$('#view .tbl .chip.type-kiosco')).length === 1, 'tabla muestra el tipo de cada venta');
  await page.click('[data-void]'); await page.waitForSelector('#pv'); await page.fill('#pv', 'prueba de anulación'); await page.click('dialog[open] #ok');
  await page.waitForTimeout(800);
  check((await text()).includes('Anulada') && (await stockOf('TEST002')) === 0, 'anular la boleta devuelve el stock (-1 → 0)');

  // --- metas ---
  await nav('metas'); await page.fill('[name=d]', '2000000'); await page.fill('[name=m]', '30000000'); await page.click('#gf button'); await page.waitForTimeout(700);
  await nav('diarias');
  check((await text()).includes('Meta diaria $2.000.000'), 'meta diaria guardada');

  // --- inventario, historial, reportes ---
  await nav('stock');
  check((await text('#ssum')).includes('sin stock') && (await page.$$('.s-tag.st.no')).length > 0, 'Stock muestra alertas de sin stock');
  await page.evaluate(() => { location.hash = 'inventario'; }); await page.waitForTimeout(300);
  check((await page.$('#slist')) !== null, 'la dirección antigua #inventario abre Stock');
  await nav('historial'); await page.click('[data-t=stock]'); await page.waitForTimeout(500);
  check((await text('#hbody')).includes('Stock inicial') && (await text('#hbody')).includes('Anulación de venta'), 'historial de movimientos');
  await page.click('[data-t=audit]'); await page.waitForTimeout(500);
  check((await text('#hbody')).includes('venta anulada'), 'auditoría');
  await nav('reportes'); await page.waitForTimeout(500);
  check(/Detalle \(\d+\)/.test(await text('#rbody')), 'reporte de ventas');
  await page.selectOption('#rt', 'f12'); await page.waitForTimeout(600);
  check((await text('#rbody')).includes('Detalle (1)'), 'reporte filtra por tipo de venta');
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
