/* SAMSUNG STOCK - aplicación del navegador.
   Acceso con PIN; todas las personas con el PIN pueden hacer todo (proyecto personal, sin roles).
   Las reglas de stock y ventas se validan en la base de datos (db/schema.sql). */
import * as S from '../shared/lib';
import { esc, formatCLP, formatDateTime, formatDay, parseCLP, todayChile } from '../shared/lib';
import type { CatalogItem, DayStat, Goals, ManualMovementKind, ModelStat, Product, ProductInput, Sale, SaleType, StockMovement, TypeStat } from '../shared/types';
import { SALE_TYPE_LABEL, SALE_TYPES } from '../shared/types';
import { rpc, setSessionExpiredHandler } from './api';
import { cameraScan, listenHardwareScanner } from './scanner';
import {
  $, $$, $opt, barChart, type BarDatum, cleanErr, confirmBox, download, errCode, guard, hbars, ico, type IconName,
  mHead, modal, pctText, progressHTML, promptBox, setAfterModalClose, stockBadge, toast,
} from './ui';

// ---------- rutas ----------
type RouteId = 'inicio' | 'stock' | 'vender' | 'diarias' | 'mensuales' | 'metas' | 'historial' | 'reportes' | 'config';
interface Route { id: RouteId; label: string; short?: string; icon: IconName; mobile?: boolean; sell?: boolean }
const ROUTES: Route[] = [
  { id: 'inicio', label: 'Inicio', icon: 'home', mobile: true },
  { id: 'stock', label: 'Stock y modelos', short: 'Stock', icon: 'box', mobile: true },
  { id: 'vender', label: 'Registrar venta', short: 'Vender', icon: 'cart', mobile: true, sell: true },
  { id: 'diarias', label: 'Ventas diarias', short: 'Ventas', icon: 'day', mobile: true },
  { id: 'mensuales', label: 'Ventas mensuales', icon: 'month' },
  { id: 'metas', label: 'Metas', icon: 'goal' },
  { id: 'historial', label: 'Historial', icon: 'hist' },
  { id: 'reportes', label: 'Reportes', icon: 'rep' },
  { id: 'config', label: 'Configuración', icon: 'cog' },
];
const isRoute = (r: string): r is RouteId => ROUTES.some((x) => x.id === r);
/** Direcciones antiguas (#inventario, #catalogo) llevan a la nueva pantalla Stock. */
const routeFromHash = (h: string): RouteId | null => (h === 'inventario' || h === 'catalogo' ? 'stock' : isRoute(h) ? h : null);

// ---------- estado ----------
interface SaleDraft { product: Product; token: string; prefill?: { price: number; qty: number } | null }
interface ReportFilter { period: S.Period; date: string; product: string; model: string; seller: string; dataset: 'ventas' | 'stock'; status: 'activa' | ''; saleType: SaleType | '' }
interface UiState {
  cat?: S.ProductFilter; inv?: S.ProductFilter;
  day?: string; month?: string;
  htab?: 'ventas' | 'stock' | 'audit'; hfrom?: string; hto?: string;
  rep?: ReportFilter; busy?: boolean;
  sf?: StockFilter; sq?: string;
}
const st = {
  authed: false,
  products: [] as Product[],
  goals: { daily: 0, monthly: 0 } as Goals,
  sellers: [] as string[],
  signature: '',
  route: 'inicio' as RouteId,
  today: todayChile(),
  sale: null as SaleDraft | null,
  live: true,
  dirty: false,
  renderToken: 0,
  ui: {} as UiState,
  saleType: 'boleta' as SaleType,
  /** Cambios de stock hechos con − / + que aún no se guardan (id -> stock nuevo). */
  pending: new Map<string, number>(),
};
const byId = (id: string): Product | undefined => st.products.find((p) => p.id === id);
const sum = <T>(arr: T[], k: (r: T) => number): number => arr.reduce((s, r) => s + (Number(k(r)) || 0), 0);
const app = (): HTMLElement => $('#app');

// Nombre del vendedor que usa ESTE dispositivo (opcional; aparece en las ventas y reportes).
const SELLER_KEY = 'ss_seller';
const getSeller = (): string => { try { return localStorage.getItem(SELLER_KEY) ?? ''; } catch { return ''; } };
const setSeller = (v: string): void => { try { localStorage.setItem(SELLER_KEY, v.trim()); } catch { /* modo privado */ } };
// Último tipo de venta usado en ESTE dispositivo (Boleta por defecto).
const TYPE_KEY = 'ss_sale_type';
const isSaleType = (v: unknown): v is SaleType => v === 'boleta' || v === 'f12' || v === 'kiosco';
try { const t = localStorage.getItem(TYPE_KEY); if (isSaleType(t)) st.saleType = t; } catch { /* modo privado */ }
const setSaleType = (t: SaleType): void => { st.saleType = t; try { localStorage.setItem(TYPE_KEY, t); } catch { /* modo privado */ } };

// ---------- datos ----------
async function loadCore(): Promise<boolean> {
  const r = await rpc('core');
  st.products = r.products;
  st.goals = r.goals;
  st.sellers = r.sellers;
  const sig = JSON.stringify([r.goals, r.sellers, r.products.map((p) => [p.id, p.stock, p.updated_at])]);
  const changed = sig !== st.signature;
  st.signature = sig;
  return changed;
}
async function stats(from: string, to: string): Promise<{ days: DayStat[]; models: ModelStat[]; types: TypeStat[] }> {
  return rpc('stats', { from, to });
}

// ---------- arranque y PIN ----------
async function boot(): Promise<void> {
  setSessionExpiredHandler(() => { if (st.authed) { st.authed = false; pinScreen('Tu sesión expiró. Ingresa el PIN de nuevo.'); } });
  setAfterModalClose(() => { if (st.dirty) { st.dirty = false; void render(); } });
  window.addEventListener('online', () => { setLive(true); void refresh(); });
  window.addEventListener('offline', () => setLive(false));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void refresh(); });
  setInterval(() => { tick(); if (document.visibilityState === 'visible') void refresh(); }, 15_000);
  listenHardwareScanner(() => st.authed, handleScan);
  window.addEventListener('beforeunload', (e) => { if (st.pending.size) e.preventDefault(); });
  try {
    const s = await rpc('session');
    if (s.authenticated) await enter(); else pinScreen();
  } catch (e) {
    if (errCode(e) === 'CONFIGURACION') return setupScreen(cleanErr(e));
    fatal(e);
  }
}
function fatal(e: unknown): void {
  app().innerHTML = `<div class="boot"><div class="errbox">No se pudo iniciar: ${esc(cleanErr(e))}</div><button class="btn" id="rl">Reintentar</button></div>`;
  $('#rl').onclick = () => location.reload();
}
function setupScreen(msg: string): void {
  app().innerHTML = `<div class="auth"><div class="card stack"><div class="brand">SAMSUNG STOCK</div>
    <h2>Falta configurar el servidor</h2><p class="errbox">${esc(msg)}</p>
    <p>En Vercel, ve a <b>Settings → Environment Variables</b> y define <b class="mono">DATABASE_URL</b> (la cadena de conexión de Neon) y <b class="mono">APP_PIN</b> (tu PIN numérico). Luego vuelve a publicar. Los pasos están en el <b>README</b>.</p></div></div>`;
}
function pinScreen(msg = ''): void {
  st.authed = false;
  $$<HTMLDialogElement>('dialog[open]').forEach((d) => d.close());
  app().innerHTML = `<div class="auth"><form class="card stack" id="af" novalidate>
    <div class="brand"><i style="color:#fff">S</i>SAMSUNG STOCK</div>
    <p class="muted">Ingresa el PIN para continuar</p>
    <div><label class="f" for="pin">PIN</label><input class="inp lg mono pin" id="pin" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="current-password" maxlength="12" required></div>
    <div id="amsg">${msg ? `<div class="warnbox">${esc(msg)}</div>` : ''}</div>
    <button class="btn primary big" type="submit">Entrar</button></form></div>`;
  const pin = $<HTMLInputElement>('#pin');
  pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, ''); });
  pin.focus();
  $<HTMLFormElement>('#af').onsubmit = async (e) => {
    e.preventDefault();
    const box = $('#amsg');
    if (!pin.value) { box.innerHTML = '<div class="errbox">Escribe el PIN.</div>'; return; }
    const b = $<HTMLButtonElement>('#af button[type=submit]');
    b.disabled = true;
    try {
      await rpc('login', { pin: pin.value });
      await enter();
    } catch (er) {
      box.innerHTML = `<div class="errbox">${esc(cleanErr(er))}</div>`;
      pin.value = '';
      pin.focus();
    } finally { b.disabled = false; }
  };
}
async function enter(): Promise<void> {
  try {
    await loadCore();
    st.authed = true;
    st.route = routeFromHash((location.hash || '#inicio').slice(1)) ?? 'inicio';
    shell();
    await render();
  } catch (e) {
    if (errCode(e) !== 'SIN_SESION') fatal(e);
  }
}
async function logout(): Promise<void> {
  await rpc('logout').catch(() => undefined);
  pinScreen();
}

// ---------- armazón y navegación ----------
let hashBound = false;
function shell(): void {
  const seller = getSeller();
  app().innerHTML = `<div class="shell">
    <aside class="side"><div class="brand"><i>S</i>SAMSUNG STOCK</div>
      <nav class="nav">${ROUTES.map((r) => `<a href="#${r.id}" data-r="${r.id}">${ico(r.icon)}<span>${esc(r.label)}</span></a>`).join('')}</nav>
      <div class="me"><b>${seller ? esc(seller) : 'Sin nombre de vendedor'}</b><span>Este dispositivo</span><br><button class="linkbtn" id="lo1">Cerrar sesión</button></div></aside>
    <main class="main" id="view"></main></div>
    <nav class="bottom" id="bottom">${ROUTES.filter((r) => r.mobile).map((r) => `<a href="#${r.id}" data-r="${r.id}" class="${r.sell ? 'sell' : ''}">${ico(r.icon)}<span>${esc(r.short ?? r.label)}</span></a>`).join('')}
      <button id="more" aria-label="Más secciones">${ico('more')}<span>Más</span></button></nav>`;
  $('#lo1').onclick = () => void logout();
  $('#more').onclick = () => {
    modal(`${mHead('Más secciones')}<div class="mb"><div class="grid g2">${ROUTES.filter((r) => !r.mobile).map((r) => `<a class="btn" href="#${r.id}" data-close>${ico(r.icon, 20)} ${esc(r.label)}</a>`).join('')}</div></div>`);
  };
  if (!hashBound) {
    hashBound = true;
    window.addEventListener('hashchange', () => {
      const r = routeFromHash((location.hash || '#inicio').slice(1));
      if (st.authed && r && r !== st.route) { st.route = r; void render(); }
      $$<HTMLDialogElement>('dialog[open]').forEach((d) => d.close());
    });
  }
}
const view = (): HTMLElement | null => $opt('#view');
function head(title: string, sub = '', actions = ''): string {
  return `<div class="top"><div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="row"><span class="live ${st.live ? '' : 'off'}" id="live">${st.live ? 'Conectado' : 'Sin conexión'}</span>${actions}</div></div>`;
}
function setLive(v: boolean): void {
  st.live = v;
  const l = $opt('#live');
  if (l) { l.className = 'live ' + (v ? '' : 'off'); l.textContent = v ? 'Conectado' : 'Sin conexión'; }
}
type View = (host: HTMLElement, token: number) => Promise<void>;
async function render(): Promise<void> {
  const host = view();
  if (!st.authed || !host) return;
  $$('[data-r]').forEach((a) => a.classList.toggle('on', a.dataset.r === st.route));
  if (location.hash.slice(1) !== st.route) history.replaceState(null, '', '#' + st.route);
  const token = ++st.renderToken;
  try { await VIEWS[st.route](host, token); } catch (e) {
    if (token === st.renderToken && errCode(e) !== 'SIN_SESION') host.innerHTML = head('Error') + `<div class="errbox">${esc(cleanErr(e))}</div>`;
  }
  window.scrollTo(0, 0);
}
const stale = (t: number): boolean => t !== st.renderToken;
const go = (r: RouteId): void => { st.route = r; void render(); };

// ---------- sincronización (consulta cada 15 s mientras la pestaña está visible) ----------
let refreshing = false;
async function refresh(): Promise<void> {
  if (!st.authed || refreshing) return;
  refreshing = true;
  try {
    const changed = await loadCore();
    setLive(true);
    if (!changed) return;
    if (st.route === 'vender') { updateSaleLive(); return; }
    if ($opt('dialog[open]') || st.ui.busy) { st.dirty = true; return; }
    if (st.route === 'stock') { // sin volver arriba ni perder lo que se está escribiendo
      if (!$opt('#slist')?.contains(document.activeElement)) drawStockList();
      return;
    }
    if (['inicio', 'diarias', 'mensuales', 'metas'].includes(st.route)) void render();
  } catch (e) {
    if (errCode(e) !== 'SIN_SESION') setLive(false);
  } finally { refreshing = false; }
}
function tick(): void {
  const t = todayChile();
  if (t !== st.today) { st.today = t; if (!$opt('dialog[open]')) void render(); }
}

const seriesFor = (days: DayStat[], from: string, to: string, hi: string): BarDatum[] => {
  const m = new Map(days.map((d) => [d.day, d.total]));
  const out: BarDatum[] = [];
  for (let d = from; d <= to; d = S.addDays(d, 1)) out.push({ label: formatDay(d), short: d.slice(8), value: m.get(d) ?? 0, hi: d === hi });
  return out;
};

// ---------- INICIO ----------
async function vInicio(host: HTMLElement, tk: number): Promise<void> {
  const today = todayChile(), mr = S.monthRange(today), from14 = S.addDays(today, -13);
  const [td, mo, last] = await Promise.all([stats(today, today), stats(mr.from, mr.to), stats(from14, today)]);
  if (stale(tk)) return;
  const dayG = S.goalProgress(sum(td.days, (d) => d.total), st.goals.daily), mS = S.monthStats(mo.days, st.goals.monthly, today);
  const sin = st.products.filter((p) => p.stock <= 0), bajo = st.products.filter((p) => S.stockStatus(p.stock, p.low_stock_threshold) === 'bajo');
  const name = getSeller().split(' ')[0];
  host.innerHTML = head(name ? `Hola, ${name}` : 'Hola', formatDay(today), `<a class="btn primary" href="#vender">${ico('cart', 20)} Registrar venta</a>`) + `
  <div class="grid g4">
    <div class="card kpi hero"><div class="l">Vendido hoy</div><div class="v">${formatCLP(dayG.sold)}</div>
      <div class="bar ${dayG.reached ? 'done' : ''}"><i style="width:${Math.min(100, dayG.pct)}%"></i></div><div class="s">${st.goals.daily ? `${pctText(dayG.pct)}% de la meta diaria · faltan ${formatCLP(dayG.remaining)}` : 'Meta diaria sin definir'}</div></div>
    <div class="card kpi"><div class="l">TV vendidos hoy</div><div class="v">${sum(td.days, (d) => d.units)}</div><div class="s">${sum(td.days, (d) => d.ops)} operaciones</div></div>
    <div class="card kpi"><div class="l">Vendido este mes</div><div class="v">${formatCLP(mS.total)}</div><div class="s">${mS.units} TV · ${st.goals.monthly ? pctText(mS.pct) + '% de la meta' : 'Meta mensual sin definir'}</div></div>
    <div class="card kpi"><div class="l">Alertas de stock</div><div class="v">${sin.length + bajo.length}</div><div class="s">${sin.length} sin stock · ${bajo.length} stock bajo</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>Ventas de los últimos 14 días</h2>${barChart(seriesFor(last.days, from14, today, today))}</div>
    <div class="card"><h2>Meta mensual</h2><div class="row between"><span class="muted">Vendido</span><b>${formatCLP(mS.total)}</b></div>${progressHTML(mS, st.goals.monthly ? `Meta ${formatCLP(st.goals.monthly)}` : 'Define la meta en “Metas”')}
      <div class="row between small"><span class="muted">Falta para la meta</span><b>${formatCLP(mS.remaining)}</b></div></div>
    <div class="card"><h2>Más vendidos hoy</h2>${hbars(S.rankModels(td.models, 5), (r) => r.units, (r) => r.units + ' u.')}</div>
    <div class="card"><h2>Productos sin stock o con stock bajo</h2>${sin.length + bajo.length
      ? sin.concat(bajo).slice(0, 8).map((p) => `<div class="row between" style="padding:6px 0"><span><b class="mono">${esc(p.short_code)}</b> <span class="muted small">${esc(p.model)} · ${p.inches ?? '?'}"</span></span>${stockBadge(p)}</div>`).join('') + (sin.length + bajo.length > 8 ? '<a class="small" href="#stock">Ver todos en Stock →</a>' : '')
      : '<div class="empty">Todo el inventario está disponible</div>'}</div>
  </div>`;
}

// ---------- filtros de catálogo / inventario ----------
const techs = (): string[] => [...new Set(st.products.map((p) => p.technology).filter(Boolean))].sort();
/** Televisores agrupados por pulgadas y, al final, un grupo con todo el audio. */
function groupProducts(list: Product[]): { title: string; items: Product[] }[] {
  const tv = S.groupByInches(list.filter((p) => p.category !== 'audio'))
    .map((g) => ({ title: g.inches ? `${g.inches}"` : 'Sin pulgadas', items: g.items }));
  const audio = list.filter((p) => p.category === 'audio')
    .sort((a, b) => S.normText(a.name).localeCompare(S.normText(b.name)));
  return audio.length ? tv.concat({ title: 'Audio', items: audio }) : tv;
}

// ---------- precios y enlace de Falabella ----------
const falabellaLink = (p: Product, cls = 'flink'): string => p.falabella_url
  ? `<a class="${cls}" href="${esc(p.falabella_url)}" target="_blank" rel="noopener noreferrer">Ver en Falabella ↗</a>` : '';
// ---------- STOCK (ver modelos, stock y cambiarlo: pensado para el teléfono) ----------
type StockFilter = 'todos' | 'bajo' | 'sin' | 'audio' | `tec:${string}`;
/** Familias de tecnología, en el orden en que se muestran. */
const TECHS = ['Micro RGB', 'OLED', 'Neo QLED', 'Mini LED', 'The Frame', 'Crystal UHD'] as const;
const techOf = (p: Product): string => {
  if (p.category === 'audio') return 'Audio';
  const t = p.technology;
  if (/Frame/i.test(t)) return 'The Frame';
  if (/HD/.test(t) && !/UHD/.test(t)) return 'Crystal UHD';
  return (TECHS as readonly string[]).includes(t) ? t : 'Crystal UHD';
};
const techClass = (t: string): string => ({ 'Micro RGB': 'rgb', OLED: 'oled', 'Neo QLED': 'neo', 'Mini LED': 'mini', 'The Frame': 'frame', 'Crystal UHD': 'crys', Audio: 'aud' } as Record<string, string>)[t] ?? 'crys';
const stockState = (stock: number, min: number): 'no' | 'lo' | 'ok' => (stock <= 0 ? 'no' : stock <= min ? 'lo' : 'ok');
const STATE_LABEL = { no: 'Sin stock', lo: 'Reponer', ok: 'OK' } as const;
/** Stock que se muestra: el editado (aún sin guardar) o el de la base. */
const shownStock = (p: Product): number => st.pending.get(p.id) ?? p.stock;

function stockMatches(p: Product, f: StockFilter, q: string): boolean {
  const s = stockState(shownStock(p), p.low_stock_threshold);
  if (f === 'bajo' && s !== 'lo') return false;
  if (f === 'sin' && s !== 'no') return false;
  if (f === 'audio' && p.category !== 'audio') return false;
  if (f.startsWith('tec:') && techOf(p) !== f.slice(4)) return false;
  if (!q) return true;
  const hay = S.normText([p.short_code, p.model, p.name, p.upc, p.technology].join(' '));
  return S.normText(q).split(/\s+/).every((t) => hay.includes(t));
}
function tvBars(): string {
  const groups = [...TECHS.filter((t) => t !== 'The Frame'), 'Audio'].map((t) => ({
    t, v: st.products.filter((p) => techOf(p) === t || (t === 'Crystal UHD' && techOf(p) === 'The Frame')).reduce((a, p) => a + Math.max(0, shownStock(p)), 0),
  }));
  const mx = Math.max(1, ...groups.map((g) => g.v)), slot = 300 / groups.length;
  const label = (t: string): string => ({ 'Micro RGB': 'RGB', 'Neo QLED': 'Neo', 'Mini LED': 'Mini', 'Crystal UHD': 'Crystal' } as Record<string, string>)[t] ?? t;
  return groups.map((g, i) => {
    const h = Math.max(4, 110 * g.v / mx), x = 30 + i * slot + (slot - 36) / 2;
    return `<rect x="${x.toFixed(1)}" y="${(172 - h).toFixed(1)}" width="36" height="${h.toFixed(1)}" rx="6" class="tb-${techClass(g.t)}"/>
      <text x="${(x + 18).toFixed(1)}" y="${(164 - h).toFixed(1)}" text-anchor="middle" class="tvn">${g.v}</text>
      <text x="${(x + 18).toFixed(1)}" y="194" text-anchor="middle" class="tvl">${esc(label(g.t))}</text>`;
  }).join('');
}
function stockSummary(): string {
  const units = st.products.reduce((a, p) => a + Math.max(0, shownStock(p)), 0);
  const withStock = st.products.filter((p) => shownStock(p) > 0).length;
  const lo = st.products.filter((p) => stockState(shownStock(p), p.low_stock_threshold) === 'lo').length;
  const no = st.products.filter((p) => shownStock(p) <= 0).length;
  return `<div><b>${units}</b><span>unidades en tienda</span></div><div><b>${withStock}</b><span>modelos con stock</span></div>
    <div class="${lo ? 'al' : ''}"><b>${lo}</b><span>a reponer</span></div><div class="${no ? 'al' : ''}"><b>${no}</b><span>sin stock</span></div>`;
}
function stockChips(): string {
  const f = st.ui.sf ?? 'todos';
  const techs = TECHS.filter((t) => st.products.some((p) => techOf(p) === t));
  const chips: [StockFilter, string][] = [['todos', 'Todos'], ['bajo', 'A reponer'], ['sin', 'Sin stock'], ...techs.map((t): [StockFilter, string] => [`tec:${t}`, t]),
    ...(st.products.some((p) => p.category === 'audio') ? [['audio', 'Audio'] as [StockFilter, string]] : [])];
  return chips.map(([k, l]) => `<button type="button" class="s-chip" data-f="${esc(k)}" aria-pressed="${f === k}">${esc(l)}</button>`).join('');
}
function stockCard(p: Product): string {
  const v = shownStock(p), changed = st.pending.has(p.id), s = stockState(v, p.low_stock_threshold), t = techOf(p);
  const price = (val: number | null, label: string, cls = ''): string => val ? `<span class="${cls}"><i>${label}</i>${formatCLP(val)}</span>` : '';
  const info = S.priceInfo(p);
  return `<article class="s-card${changed ? ' chg' : ''}" data-id="${p.id}">
    <div class="s-main">
      <h3 class="s-m">${esc(shortName(p))}</h3>
      <div class="s-cds"><span><i>Código</i> ${esc(p.short_code)}</span>${p.model ? `<span><i>Modelo</i> ${esc(p.model)}</span>` : ''}</div>
      <div class="s-pr">${price(p.price, 'Internet')}${price(p.cmr_price, 'CMR', 'cmr')}${p.normal_price && p.normal_price > (info.best || 0) ? `<span class="nor"><i>Normal${info.discountPct ? ` · -${info.discountPct}%` : ''}</i><s>${formatCLP(p.normal_price)}</s></span>` : ''}${p.falabella_url ? `<a href="${esc(p.falabella_url)}" target="_blank" rel="noopener noreferrer">Ver en Falabella ↗</a>` : ''}</div>
      <div class="s-tags"><span class="s-tag st ${s}">${STATE_LABEL[s]}</span><span class="s-tag tec ${techClass(t)}">${esc(t === 'Audio' ? p.technology || 'Audio' : p.technology || t)}</span>${p.needs_review ? '<span class="s-tag rev">Revisar datos</span>' : ''}${info.expired ? '<span class="s-tag rev">Oferta vencida</span>' : ''}</div>
    </div>
    <div class="s-stk"><span class="s-stl">Stock</span>
      <div class="s-step"><button type="button" data-a="dec" aria-label="Restar una unidad de ${esc(shortName(p))}">−</button><input type="number" min="0" inputmode="numeric" data-a="set" value="${v}" aria-label="Stock de ${esc(shortName(p))}"><button type="button" data-a="inc" aria-label="Sumar una unidad a ${esc(shortName(p))}">+</button></div>
      <span class="s-stl">${changed ? `antes ${p.stock}` : v > 0 ? `${v} para venta` : 'sin unidades'}</span></div>
    <div class="s-row"><button type="button" class="s-lnk" data-a="sell">Vender</button><span class="sp"></span><button type="button" class="s-lnk" data-a="ficha">Ver ficha</button></div>
  </article>`;
}
function drawStockList(): void {
  const host = $opt('#slist');
  if (!host) return;
  const f = st.ui.sf ?? 'todos', q = st.ui.sq ?? '';
  const groups = groupProducts(st.products.filter((p) => stockMatches(p, f, q)));
  host.innerHTML = groups.length ? groups.map((g) => {
    const units = g.items.reduce((a, p) => a + Math.max(0, shownStock(p)), 0);
    return `<section class="s-grp"><h2 class="s-gh"><span>${g.title === 'Audio' ? 'Audio' : g.title.replace('"', ' pulgadas')}</span><span class="muted">${units} ${units === 1 ? 'disponible' : 'disponibles'}</span></h2><div class="s-list">${g.items.map(stockCard).join('')}</div></section>`;
  }).join('') : `<div class="empty card">${st.products.length ? 'Ningún modelo coincide con el filtro.' : 'El catálogo está vacío. Agrega un producto o impórtalos desde Configuración.'}</div>`;
  const sum = $opt('#ssum'); if (sum) sum.innerHTML = stockSummary();
  const bars = $opt('#tvbars'); if (bars) bars.innerHTML = tvBars();
  drawSaveBar();
}
function drawSaveBar(): void {
  const bar = $opt('#ssave');
  if (!bar) return;
  const n = st.pending.size;
  bar.classList.toggle('on', n > 0);
  const lbl = $opt('#spend'); if (lbl) lbl.textContent = n === 1 ? '1 cambio sin guardar' : `${n} cambios sin guardar`;
}
function setPending(p: Product, value: number): void {
  const v = Math.max(0, Math.min(100000, Math.floor(value) || 0));
  if (v === p.stock) st.pending.delete(p.id); else st.pending.set(p.id, v);
  const card = $opt(`.s-card[data-id="${p.id}"]`);
  if (card) card.outerHTML = stockCard(p);
  const sum = $opt('#ssum'); if (sum) sum.innerHTML = stockSummary();
  const bars = $opt('#tvbars'); if (bars) bars.innerHTML = tvBars();
  drawSaveBar();
}
async function saveStock(): Promise<void> {
  if (!st.pending.size) return;
  const note = ($opt<HTMLInputElement>('#snote')?.value ?? '').trim();
  const items = [...st.pending.entries()].map(([id, target]) => ({ product: id, expected: byId(id)?.stock ?? 0, target }));
  const btn = $<HTMLButtonElement>('#ssv');
  await guard(btn, async () => {
    try {
      const r = await rpc('setStocks', { items, note });
      st.pending.clear();
      await loadCore();
      drawStockList();
      const n = $opt<HTMLInputElement>('#snote'); if (n) n.value = '';
      toast(r.changed === 1 ? 'Stock guardado (1 modelo)' : `Stock guardado (${r.changed} modelos)`, 'ok');
    } catch (e) {
      if (errCode(e) === 'CAMBIO_CONCURRENTE') { await loadCore(); drawStockList(); }
      throw e;
    }
  });
}
async function vStock(host: HTMLElement): Promise<void> {
  const tv = st.products.filter((p) => p.category !== 'audio').length;
  host.innerHTML = `<section class="s-hero"><div class="s-hin">
      <div><p class="s-k">Samsung · Televisores y audio</p><h1>Stock</h1>
        <p class="s-upd">${tv} televisores · ${st.products.length - tv} de audio</p>
        <span class="live s-live ${st.live ? '' : 'off'}" id="live">${st.live ? 'Conectado' : 'Sin conexión'}</span></div>
      <svg class="s-tv" viewBox="0 0 360 250" role="img" aria-label="Unidades en tienda por tecnología"><rect x="10" y="8" width="340" height="206" rx="16" class="tvf"/><rect x="20" y="18" width="320" height="186" rx="8" class="tvs"/><g id="tvbars">${tvBars()}</g><rect x="150" y="214" width="60" height="16" class="tvf"/><rect x="110" y="228" width="140" height="8" rx="4" class="tvf"/></svg>
    </div></section>
    <div class="s-sum" id="ssum">${stockSummary()}</div>
    <div class="s-chips" id="schips">${stockChips()}</div>
    <div class="s-tools"><input type="search" class="s-q" id="sqs" placeholder="Buscar modelo o código" value="${esc(st.ui.sq ?? '')}" autocomplete="off"><button type="button" class="btn" id="np">+ Nuevo</button></div>
    <p class="small muted s-note">${(() => { const d = st.products.map((p) => p.prices_checked_at).filter(Boolean).sort().pop(); return d ? `Precios de Falabella revisados el ${S.formatYmd(d)}. Toca "Ver en Falabella" para comprobarlos.` : ''; })()}</p>
    <div id="slist"></div>
    <div class="s-save" id="ssave"><div class="in"><b id="spend"></b><input class="s-nt" id="snote" placeholder="Nota (opcional): llegada de pedido, conteo…" maxlength="300"><button type="button" class="btn" id="sdis">Descartar</button><button type="button" class="btn primary" id="ssv">Guardar</button></div></div>`;
  drawStockList();
  $('#schips').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-f]');
    if (!b) return;
    st.ui.sf = b.dataset.f as StockFilter;
    $('#schips').innerHTML = stockChips();
    drawStockList();
  });
  $<HTMLInputElement>('#sqs').addEventListener('input', (e) => { st.ui.sq = (e.target as HTMLInputElement).value; drawStockList(); });
  $('#np').onclick = () => productForm();
  $('#ssv').onclick = () => void saveStock();
  $('#sdis').onclick = () => { st.pending.clear(); drawStockList(); };
  const list = $('#slist');
  list.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    const card = b?.closest<HTMLElement>('.s-card');
    const p = card ? byId(card.dataset.id ?? '') : undefined;
    if (!b || !p) return;
    const a = b.dataset.a;
    if (a === 'inc') setPending(p, shownStock(p) + 1);
    else if (a === 'dec') setPending(p, shownStock(p) - 1);
    else if (a === 'ficha') productModal(p.id);
    else if (a === 'sell') { st.sale = { product: p, token: S.uuid() }; go('vender'); }
  });
  list.addEventListener('change', (e) => {
    const inp = e.target as HTMLInputElement;
    if (inp.dataset.a !== 'set') return;
    const p = byId(inp.closest<HTMLElement>('.s-card')?.dataset.id ?? '');
    if (p) setPending(p, Number(inp.value));
  });
}

function barcodeBlock(p: Product, big = false): string {
  if (!p.upc) return '<div class="warnbox">Este producto no tiene UPC registrado: no se puede generar código de barras.</div>';
  const svg = S.barcodeSVG(p.upc, { height: big ? 90 : 60, module: big ? 3 : 2 });
  return svg ? `<div class="bc" data-zoom="${p.id}" title="Toca para ampliar">${svg}</div>` : '<div class="warnbox">El UPC registrado no tiene un formato válido (8, 12, 13 o 14 dígitos). Corrígelo para generar el código.</div>';
}
function zoomBarcode(p: Product): void {
  const svg = S.barcodeSVG(p.upc, { height: 140, module: 4 });
  modal(`${mHead('Código de barras')}<div class="zoom">${svg}</div><div class="mb"><b>${esc(p.name)}</b><div class="muted small">Código ${esc(p.short_code)} · UPC ${esc(p.upc)}</div></div><div class="mf"><button class="btn" data-close>Cerrar</button><button class="btn primary" id="pr">Imprimir</button></div>`,
    { wide: true, onMount: (d) => { $('#pr', d).onclick = () => printBarcode(p); } });
}
function printBarcode(p: Product): void {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const w = f.contentWindow;
  if (!w) return;
  w.document.open();
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(p.short_code)}</title><style>body{font:14px sans-serif;text-align:center;margin:24px}svg{width:340px;height:auto}h3{margin:6px 0}</style><h3>${esc(p.name)}</h3><div>Código ${esc(p.short_code)} · Modelo ${esc(p.model)}</div>${S.barcodeSVG(p.upc, { height: 90, module: 3 })}`);
  w.document.close();
  setTimeout(() => { w.focus(); w.print(); setTimeout(() => f.remove(), 2000); }, 250);
}
function priceTable(p: Product): string {
  const info = S.priceInfo(p);
  const row = (label: string, v: string): string => `<div><div class="small muted">${label}</div><b>${v}</b></div>`;
  return `<div class="grid g3">
    ${row('Precio CMR', p.cmr_price ? `<span class="cmrtxt">${formatCLP(p.cmr_price)}</span>` : '—')}
    ${row('Precio internet', p.price ? formatCLP(p.price) : '—')}
    ${row('Precio normal', p.normal_price ? `<s>${formatCLP(p.normal_price)}</s>${info.discountPct ? ` <span class="dsc">-${info.discountPct}%</span>` : ''}` : '—')}</div>
    <div class="small muted">${p.offer_until ? (info.expired ? `<span class="chip bajo">Oferta vencida el ${S.formatYmd(p.offer_until)}</span>` : `Oferta válida hasta el ${S.formatYmd(p.offer_until)}`) : ''}${p.seller ? `${p.offer_until ? ' · ' : ''}Vendido por ${esc(p.seller)}` : ''}${p.prices_checked_at ? ` · Precios revisados el ${S.formatYmd(p.prices_checked_at)}` : ''}</div>`;
}
function productModal(id: string): void {
  const p = byId(id);
  if (!p) return;
  modal(`${mHead(p.short_code)}<div class="mb stack">
    <div><h2>${esc(p.name) || '(sin nombre)'}</h2><div class="muted">Modelo ${esc(p.model) || '—'}</div></div>
    ${p.needs_review ? `<div class="warnbox">Datos pendientes de revisión manual${p.review_note ? ': ' + esc(p.review_note) : ''}</div>` : ''}
    ${priceTable(p)}
    ${p.falabella_url ? `<a class="btn" href="${esc(p.falabella_url)}" target="_blank" rel="noopener noreferrer">Ver este modelo en Falabella ↗</a>` : ''}
    <div class="grid g2"><div><div class="small muted">Código corto</div><b class="mono">${esc(p.short_code)}</b></div><div><div class="small muted">UPC</div><b class="mono">${esc(p.upc) || '—'}</b></div>
      <div><div class="small muted">${p.category === 'audio' ? 'Tipo' : 'Pulgadas / Tecnología'}</div><b>${p.category === 'audio' ? esc(p.technology) || 'Audio' : `${p.inches ? p.inches + '"' : '—'} · ${esc(p.technology) || '—'}`}</b></div>
      <div><div class="small muted">Stock disponible</div>${stockBadge(p)}</div><div><div class="small muted">Alerta de stock bajo desde</div><b>${p.low_stock_threshold} u.</b></div></div>
    <div><div class="small muted" style="margin-bottom:6px">Código de barras (generado desde el UPC)</div>${barcodeBlock(p)}</div></div>
    <div class="mf"><button class="btn danger" id="del">Eliminar</button><button class="btn" id="ed">Editar</button><button class="btn" id="mv">Mover stock</button>${p.upc && S.barcodeBits(p.upc) ? '<button class="btn" id="pr">Imprimir código</button>' : ''}<button class="btn primary" id="sl">Vender</button></div>`, {
    onMount: (d, close) => {
      $opt('[data-zoom]', d)?.addEventListener('click', () => zoomBarcode(p));
      const pr = $opt('#pr', d);
      if (pr) pr.onclick = () => printBarcode(p);
      $('#sl', d).onclick = () => { close(); st.sale = { product: p, token: S.uuid() }; go('vender'); };
      $('#ed', d).onclick = () => { close(); productForm(p); };
      $('#mv', d).onclick = () => { close(); stockForm(p); };
      $('#del', d).onclick = async () => {
        if (!(await confirmBox('Eliminar producto', `Se quitará <b>${esc(p.short_code)}</b> del catálogo. El historial de ventas y movimientos se conserva intacto.`, 'Eliminar', true))) return;
        close();
        await guard(null, async () => { await rpc('deleteProduct', { id: p.id }); toast('Producto eliminado del catálogo', 'ok'); await loadCore(); await render(); });
      };
    },
  });
}
const EMPTY_PRODUCT: ProductInput = {
  short_code: '', name: '', model: '', upc: '', inches: null, technology: '', price: 0, low_stock_threshold: 2, needs_review: false, review_note: '',
  category: 'tv', cmr_price: null, normal_price: null, offer_until: null, falabella_url: null, seller: '', prices_checked_at: null,
};
function productForm(p?: Product): void {
  const v: ProductInput = p ?? EMPTY_PRODUCT;
  const money = (n: number | null): string => (n ? esc(String(n)) : '');
  modal(`${mHead(p ? 'Editar producto' : 'Nuevo producto')}<form id="pf"><div class="mb stack">
    <div class="grid g2"><div><label class="f">Código corto *</label><input class="inp mono" name="short_code" value="${esc(v.short_code)}" required inputmode="numeric"></div>
    <div><label class="f">Categoría</label><select class="inp" name="category"><option value="tv" ${v.category === 'tv' ? 'selected' : ''}>Televisor</option><option value="audio" ${v.category === 'audio' ? 'selected' : ''}>Audio (barra, parlante)</option></select></div></div>
    <div><label class="f">Nombre completo</label><input class="inp" name="name" value="${esc(v.name)}"></div>
    <div class="grid g2"><div><label class="f">Modelo comercial</label><input class="inp" name="model" value="${esc(v.model)}"></div>
    <div><label class="f">UPC (8, 12, 13 o 14 dígitos)</label><input class="inp mono" name="upc" value="${esc(v.upc ?? '')}" inputmode="numeric" maxlength="14"></div></div>
    <div class="grid g3"><div><label class="f">Tecnología / tipo</label><input class="inp" name="technology" list="techs" value="${esc(v.technology)}"><datalist id="techs">${[...new Set(['OLED', 'Neo QLED', 'QLED', 'Crystal UHD', 'Mini LED', 'Micro RGB', 'The Frame', 'Soundbar', 'Parlante'].concat(techs()))].map((t) => `<option>${esc(t)}</option>`).join('')}</datalist></div>
    <div><label class="f">Pulgadas</label><input class="inp" name="inches" value="${esc(v.inches ?? '')}" inputmode="numeric"></div>
    <div><label class="f">Alerta stock bajo (≤)</label><input class="inp" name="low" value="${v.low_stock_threshold}" inputmode="numeric"></div></div>
    <div class="grid g3"><div><label class="f">Precio CMR</label><input class="inp" name="cmr" value="${money(v.cmr_price)}" inputmode="numeric" placeholder="Opcional"></div>
    <div><label class="f">Precio internet *</label><input class="inp" name="price" value="${money(v.price)}" inputmode="numeric"></div>
    <div><label class="f">Precio normal</label><input class="inp" name="normal" value="${money(v.normal_price)}" inputmode="numeric" placeholder="El tachado"></div></div>
    <div class="grid g2"><div><label class="f">Oferta válida hasta</label><input class="inp" type="date" name="until" value="${esc(v.offer_until ?? '')}"></div>
    <div><label class="f">Vendido por</label><input class="inp" name="seller" list="sellersF" value="${esc(v.seller)}"><datalist id="sellersF"><option>Falabella</option><option>Samsung</option></datalist></div></div>
    <div><label class="f">Enlace al producto en Falabella</label><input class="inp" name="url" type="url" value="${esc(v.falabella_url ?? '')}" placeholder="https://www.falabella.com/falabella-cl/product/..."></div>
    ${p ? '' : '<div><label class="f">Stock inicial (opcional)</label><input class="inp" name="stock0" inputmode="numeric" value=""></div>'}
    <label class="row"><input type="checkbox" name="rev" ${v.needs_review ? 'checked' : ''}> Marcar para revisión manual</label>
    <div><label class="f">Nota de revisión</label><input class="inp" name="note" value="${esc(v.review_note)}"></div><div id="pfe"></div></div>
    <div class="mf"><button type="button" class="btn" data-close>Cancelar</button><button class="btn primary" type="submit">Guardar</button></div></form>`, {
    onMount: (d, close) => {
      $<HTMLFormElement>('#pf', d).onsubmit = async (ev) => {
        ev.preventDefault();
        const f = new FormData(ev.target as HTMLFormElement), g = (k: string): string => String(f.get(k) ?? '').trim();
        const err = (t: string): void => { $('#pfe', d).innerHTML = `<div class="errbox">${esc(t)}</div>`; };
        const upc = g('upc').replace(/\s/g, '');
        if (!g('short_code')) return err('El código corto es obligatorio.');
        if (upc && !S.isSupportedUPC(upc)) return err('El UPC debe tener 8, 12, 13 o 14 dígitos numéricos.');
        const inches = g('inches') ? parseInt(g('inches'), 10) : null;
        if (g('inches') && !(inches && inches > 0)) return err('Pulgadas no válidas.');
        const url = g('url');
        if (url && !S.isFalabellaUrl(url)) return err('El enlace debe empezar con https://www.falabella.com/');
        const pricesChanged = !p || parseCLP(g('price')) !== p.price || (parseCLP(g('cmr')) || null) !== p.cmr_price || (parseCLP(g('normal')) || null) !== p.normal_price;
        const row: ProductInput = {
          short_code: g('short_code'), name: g('name'), model: g('model'), upc: upc || null, inches, technology: g('technology'),
          price: parseCLP(g('price')), low_stock_threshold: Math.max(0, parseInt(g('low'), 10) || 0),
          needs_review: f.get('rev') === 'on', review_note: g('note'),
          category: g('category') === 'audio' ? 'audio' : 'tv',
          cmr_price: parseCLP(g('cmr')) || null, normal_price: parseCLP(g('normal')) || null,
          offer_until: g('until') || null, falabella_url: url || null, seller: g('seller'),
          prices_checked_at: pricesChanged ? todayChile() : (p?.prices_checked_at ?? null),
        };
        if (upc && !S.validCheckDigit(upc) && !(await confirmBox('UPC sospechoso', 'El dígito verificador de este UPC no coincide. Puede haber un error de digitación. ¿Guardar de todos modos?', 'Guardar igual'))) return;
        await guard($<HTMLButtonElement>('button[type=submit]', d), async () => {
          if (p) await rpc('updateProduct', { id: p.id, product: row });
          else await rpc('createProduct', { product: row, initialStock: parseInt(g('stock0'), 10) || 0 });
          toast('Producto guardado', 'ok'); close(); await loadCore(); await render();
        });
      };
    },
  });
}
function stockForm(p: Product): void {
  modal(`${mHead('Mover stock · ' + p.short_code)}<form id="sf"><div class="mb stack"><div>${esc(p.name)} <div class="small muted">Stock actual: <b>${p.stock}</b></div></div>
    <div><label class="f">Tipo de movimiento</label><select class="inp" name="kind"><option value="entrada">Entrada (agregar unidades)</option><option value="salida">Salida manual (descontar)</option><option value="inicial">Stock inicial (una sola vez)</option></select></div>
    <div><label class="f">Cantidad</label><input class="inp lg" name="qty" inputmode="numeric" required></div><div><label class="f">Nota</label><input class="inp" name="note" placeholder="Ej.: llegada de pedido, merma, daño"></div></div>
    <div class="mf"><button type="button" class="btn" data-close>Cancelar</button><button class="btn primary" type="submit">Registrar</button></div></form>`, {
    onMount: (d, close) => {
      $('[name=qty]', d).focus();
      $<HTMLFormElement>('#sf', d).onsubmit = async (ev) => {
        ev.preventDefault();
        const f = new FormData(ev.target as HTMLFormElement);
        const q = parseInt(String(f.get('qty') ?? ''), 10);
        if (!(q > 0)) { toast('Ingresa una cantidad mayor a 0', 'err'); return; }
        await guard($<HTMLButtonElement>('button[type=submit]', d), async () => {
          await rpc('adjustStock', { product: p.id, kind: String(f.get('kind')) as ManualMovementKind, qty: q, note: String(f.get('note') ?? '') });
          toast('Movimiento registrado', 'ok'); close(); await loadCore(); await render();
        });
      };
    },
  });
}

// ---------- REGISTRAR VENTA ----------
const TYPE_INFO: Record<SaleType, { hint: string }> = {
  boleta: { hint: 'Venta por caja · descuenta stock' },
  f12: { hint: 'Despacho desde tienda · no descuenta stock' },
  kiosco: { hint: 'Venta por internet · no descuenta stock' },
};
const typeChip = (t: SaleType): string => `<span class="chip type-${t}">${SALE_TYPE_LABEL[t]}</span>`;
/** Nombre corto para el desplegable: sin "Vision AI Smart TV", "(2026)", etc. */
const shortName = (p: Product): string => p.name
  .replace(/\s*Vision AI Smart TV|\s*Smart TV|\s*\+\s*Control por Voz|\s*\(\d{4}\)/gi, '').replace(/\s{2,}/g, ' ').trim() || p.model || p.short_code;
const byShelf = (a: Product, b: Product): number =>
  (a.category === b.category ? 0 : a.category === 'tv' ? -1 : 1) || (a.inches ?? 999) - (b.inches ?? 999) || S.normText(shortName(a)).localeCompare(S.normText(shortName(b)));
function modelOptions(selected?: string): string {
  const withStock = st.products.filter((p) => p.stock > 0).sort(byShelf);
  const without = st.products.filter((p) => p.stock <= 0).sort(byShelf);
  const opt = (p: Product): string => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(shortName(p))} · ${p.stock > 0 ? `${p.stock} en stock` : 'sin stock'} · ${formatCLP(p.cmr_price ?? p.price)}</option>`;
  return `<option value="">${st.products.length ? 'Elige un modelo…' : 'El catálogo está vacío'}</option>`
    + (withStock.length ? `<optgroup label="Con stock en tienda (${withStock.length})">${withStock.map(opt).join('')}</optgroup>` : '')
    + (without.length ? `<optgroup label="Sin stock en tienda (${without.length})">${without.map(opt).join('')}</optgroup>` : '');
}
function typeButtons(): string {
  return SALE_TYPES.map((t) => `<button type="button" class="typebtn ${st.saleType === t ? 'on' : ''}" data-type="${t}" aria-pressed="${st.saleType === t}"><b>${SALE_TYPE_LABEL[t]}</b><span>${TYPE_INFO[t].hint}</span></button>`).join('');
}
async function vVender(host: HTMLElement, tk: number): Promise<void> {
  host.innerHTML = head('Registrar venta', '<span id="todaysum" class="muted">Cargando resumen de hoy…</span>', `<button class="btn" id="scanbtn">${ico('scan', 20)} Escanear</button>`) + `<div class="sellwrap">
    <div class="card stack"><div><label class="f">Tipo de venta</label><div class="typeseg" id="stype">${typeButtons()}</div></div>
      <div><label class="f" for="smodel">Modelo</label><select class="inp" id="smodel">${modelOptions(st.sale?.product.id)}</select></div>
      <details class="small"><summary class="muted">Buscar por código, UPC o escanear</summary>
        <input class="inp" id="sq" placeholder="Ej.: 80758957" inputmode="search" autocomplete="off" style="margin-top:8px"><div class="results" id="sres"></div></details></div>
    <div id="spanel" style="margin-top:14px"></div></div>`;
  $('#scanbtn').onclick = () => void cameraScan(handleScan);
  $$<HTMLButtonElement>('#stype .typebtn').forEach((b) => {
    b.onclick = () => {
      setSaleType(b.dataset.type as SaleType);
      $('#stype').innerHTML = typeButtons();
      $$<HTMLButtonElement>('#stype .typebtn').forEach((x) => { x.onclick = b.onclick; });
      keepDraftValues(); salePanel();
    };
  });
  const sel = $<HTMLSelectElement>('#smodel');
  sel.onchange = () => { if (sel.value) selectProduct(byId(sel.value)); else { st.sale = null; salePanel(); } };
  const q = $<HTMLInputElement>('#sq'), res = $('#sres');
  q.addEventListener('input', () => {
    const r = S.searchProducts(st.products, q.value).slice(0, 8);
    res.innerHTML = q.value.trim() ? (r.length ? r.map((p) => `<button class="res" data-id="${p.id}"><span><b class="mono">${esc(p.short_code)}</b> · ${esc(p.model) || '—'}<div class="small muted">${esc(shortName(p))}</div></span><span>${stockBadge(p)}</span></button>`).join('') : '<div class="empty">No se encontró ningún producto</div>') : '';
    $$('.res', res).forEach((b) => { b.onclick = () => selectProduct(byId(b.dataset.id ?? '')); });
  });
  q.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const m = S.matchScan(st.products, q.value);
    if (m) selectProduct(m); else $opt('.res', res)?.click();
  });
  const current = st.sale ? byId(st.sale.product.id) : undefined;
  if (st.sale && current) { st.sale.product = current; salePanel(); } else st.sale = null;
  try {
    const t = todayChile(), s = await stats(t, t);
    const el = $opt('#todaysum');
    if (!stale(tk) && el) el.textContent = `Hoy: ${formatCLP(sum(s.days, (d) => d.total))} · ${sum(s.days, (d) => d.units)} TV · ${sum(s.days, (d) => d.ops)} operaciones`;
  } catch { /* el resumen es opcional */ }
}
/** Guarda precio y cantidad escritos antes de redibujar el panel (p. ej. al cambiar el tipo). */
function keepDraftValues(): void {
  const sp = $opt<HTMLInputElement>('#sp'), sq = $opt<HTMLInputElement>('#sqty');
  if (st.sale && sp && sq) st.sale.prefill = { price: parseCLP(sp.value), qty: parseInt(sq.value, 10) || 1 };
}
function selectProduct(p: Product | undefined, prefill?: SaleDraft['prefill']): void {
  if (!p) return;
  st.sale = { product: p, token: S.uuid(), prefill: prefill ?? null };
  const q = $opt<HTMLInputElement>('#sq');
  if (q) { q.value = ''; $('#sres').innerHTML = ''; }
  const sel = $opt<HTMLSelectElement>('#smodel');
  if (sel) sel.value = p.id;
  salePanel();
}
function salePanel(): void {
  const sale = st.sale, p = sale ? byId(sale.product.id) : undefined, host = $opt('#spanel');
  if (!host) return;
  if (!sale || !p) { host.innerHTML = ''; return; }
  const type = st.saleType, label = SALE_TYPE_LABEL[type];
  const pf = sale.prefill, price0 = pf?.price || p.price, qty0 = pf?.qty ?? 1;
  host.innerHTML = `<div class="card stack"><div class="row between"><div><span class="mono" style="font-size:1.3rem;font-weight:800;color:var(--blue)">${esc(p.short_code)}</span><div style="font-weight:700">${esc(p.name) || '(sin nombre)'}</div><div class="muted small">Modelo ${esc(p.model) || '—'} · ${p.inches ? p.inches + '"' : ''} ${esc(p.technology)}</div></div><div class="right"><div class="small muted">Stock en tienda</div><div id="sstock">${stockBadge(p)}</div></div></div>
    ${p.upc ? `<div class="row"><div><div class="small muted">UPC</div><b class="mono">${esc(p.upc)}</b></div>${S.barcodeBits(p.upc) ? `<div style="margin-left:auto">${barcodeBlock(p)}</div>` : ''}</div>` : ''}
    ${type === 'boleta'
      ? (p.stock <= 0 ? '<div class="errbox">Sin stock en tienda. Si igual necesitas registrar la boleta, se te pedirá confirmar la excepción.</div>' : `<div class="okbox small">Boleta: al confirmar se descuenta del stock de la tienda (quedarán ${Math.max(0, p.stock - qty0)}).</div>`)
      : `<div class="infobox small">${label}: se registra la venta y suma a las metas, pero <b>no descuenta stock</b> de la tienda.</div>`}
    ${p.price || p.cmr_price ? `<div class="row pricechips">${p.cmr_price ? `<button type="button" class="btn sm" data-price="${p.cmr_price}"><span class="cmrtag">CMR</span> ${formatCLP(p.cmr_price)}</button>` : ''}${p.price ? `<button type="button" class="btn sm" data-price="${p.price}">Internet ${formatCLP(p.price)}</button>` : ''}${p.normal_price ? `<button type="button" class="btn sm" data-price="${p.normal_price}">Normal ${formatCLP(p.normal_price)}</button>` : ''}${falabellaLink(p, 'flink small')}</div>${p.offer_until && S.priceInfo(p).expired ? `<div class="warnbox">La oferta registrada venció el ${S.formatYmd(p.offer_until)}. Revisa el precio en Falabella.</div>` : ''}` : ''}
    <div class="grid g2"><div><label class="f">Precio de venta unitario (CLP)</label><input class="inp lg" id="sp" inputmode="numeric" value="${price0 ? parseCLP(price0).toLocaleString('es-CL') : ''}" placeholder="$0" autocomplete="off"></div>
    <div><label class="f">Cantidad</label><div class="stepper"><button type="button" id="qm">−</button><input class="inp lg" id="sqty" inputmode="numeric" value="${qty0}"><button type="button" id="qp">+</button></div></div></div>
    <div><label class="f">Vendedor (opcional, se recuerda en este dispositivo)</label><input class="inp" id="sseller" list="sellers" value="${esc(getSeller())}" autocomplete="off" maxlength="80"><datalist id="sellers">${st.sellers.map((s) => `<option>${esc(s)}</option>`).join('')}</datalist></div>
    <div class="row between"><span class="muted">Total de la venta</span><span class="total" id="stotal">$0</span></div><div id="smsg"></div>
    <button class="btn primary big" id="sgo">Confirmar venta · ${label}</button><button class="btn" id="scancel">Cancelar</button></div>`;
  const sp = $<HTMLInputElement>('#sp'), sq = $<HTMLInputElement>('#sqty');
  const calc = (): void => { $('#stotal').textContent = formatCLP(parseCLP(sp.value) * (parseInt(sq.value, 10) || 0)); };
  sp.addEventListener('input', () => { const n = parseCLP(sp.value); sp.value = n ? n.toLocaleString('es-CL') : ''; calc(); });
  sq.addEventListener('input', () => { sq.value = sq.value.replace(/\D/g, ''); calc(); });
  $$<HTMLButtonElement>('[data-price]', host).forEach((b) => { b.onclick = () => { sp.value = Number(b.dataset.price).toLocaleString('es-CL'); calc(); sq.focus(); }; });
  $('#qm').onclick = () => { sq.value = String(Math.max(1, (parseInt(sq.value, 10) || 1) - 1)); calc(); };
  $('#qp').onclick = () => { sq.value = String((parseInt(sq.value, 10) || 0) + 1); calc(); };
  $('#scancel').onclick = () => { st.sale = null; salePanel(); $opt('#sq')?.focus(); };
  $('#sgo').onclick = () => void confirmSale(false);
  calc();
  (price0 ? sq : sp).focus();
}
async function confirmSale(allowNegative: boolean): Promise<void> {
  const sale = st.sale, p = sale ? byId(sale.product.id) : undefined;
  if (!sale || !p) return;
  const price = parseCLP($<HTMLInputElement>('#sp').value), qty = parseInt($<HTMLInputElement>('#sqty').value, 10);
  const seller = $<HTMLInputElement>('#sseller').value.trim();
  const msg = (t: string): void => { $('#smsg').innerHTML = `<div class="errbox">${esc(t)}</div>`; };
  if (!(price > 0)) return msg('Ingresa el precio de venta.');
  if (!(qty > 0)) return msg('La cantidad debe ser al menos 1.');
  const btn = $<HTMLButtonElement>('#sgo');
  btn.disabled = true; btn.textContent = 'Registrando…'; st.ui.busy = true;
  try {
    const saleType = st.saleType;
    const r = await rpc('registerSale', { product: p.id, qty, price, token: sale.token, seller, allowNegative, saleType });
    setSeller(seller);
    st.sale = null; st.ui.busy = false;
    await loadCore();
    const sel = $opt<HTMLSelectElement>('#smodel');
    if (sel) sel.innerHTML = modelOptions();
    $('#spanel').innerHTML = `<div class="card stack"><div class="okbox">${r.duplicate ? 'Esta venta ya estaba registrada (no se duplicó).' : `¡Venta ${SALE_TYPE_LABEL[r.sale_type]} registrada!`}</div>
      <div class="row between"><span>${typeChip(r.sale_type)} ${qty} × ${esc(p.short_code)} · ${esc(p.model)}</span><b>${formatCLP(r.total)}</b></div><div class="small muted">${r.sale_type === 'boleta' ? `Stock restante en tienda: ${byId(p.id)?.stock ?? '—'}` : 'Stock de tienda sin cambios'}${r.seller_name ? ' · ' + esc(r.seller_name) : ''} · ${formatDateTime(r.sold_at)}</div>
      <button class="btn primary big" id="snew">Nueva venta</button></div>`;
    $('#snew').onclick = () => { $('#spanel').innerHTML = ''; void render(); };
    toast('Venta registrada', 'ok');
  } catch (e) {
    st.ui.busy = false; btn.disabled = false; btn.textContent = `Confirmar venta · ${SALE_TYPE_LABEL[st.saleType]}`;
    if (errCode(e) === 'STOCK_INSUFICIENTE' && !allowNegative) {
      if (await confirmBox('Boleta sin stock suficiente', `${esc(cleanErr(e))}<br><br>¿Registrar la boleta de todos modos? El stock quedará negativo y la venta quedará marcada como excepción. Si el producto sale de otra forma, cambia el tipo a F12 o Kiosco.`, 'Vender igual')) return confirmSale(true);
    } else msg(cleanErr(e));
  }
}
function updateSaleLive(): void {
  const sel = $opt<HTMLSelectElement>('#smodel');
  if (sel && !st.ui.busy) sel.innerHTML = modelOptions(st.sale?.product.id);
  if (!st.sale) return;
  const p = byId(st.sale.product.id), el = $opt('#sstock');
  if (p && el) el.innerHTML = stockBadge(p);
}
function handleScan(code: string): void {
  const p = S.matchScan(st.products, code);
  if (!p) { toast(`Código ${code} no está en el catálogo`, 'err'); return; }
  toast(`Producto: ${p.short_code}`, 'ok');
  if (st.route === 'vender') selectProduct(p); else { st.sale = { product: p, token: S.uuid() }; go('vender'); }
}

// ---------- tabla de ventas (compartida) ----------
function salesTable(rows: Sale[]): string {
  if (!rows.length) return '<div class="empty">Sin operaciones</div>';
  return `<div class="scroll"><table class="tbl"><thead><tr><th>Fecha y hora</th><th>Tipo</th><th>Producto</th><th class="right">Cant.</th><th class="right">Precio</th><th class="right">Total</th><th>Vendedor</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr class="${r.status === 'anulada' ? 'void' : ''}"><td class="nowrap">${formatDateTime(r.sold_at)}</td><td>${typeChip(r.sale_type)}</td><td><b class="mono">${esc(r.short_code)}</b> <span class="muted small">${esc(r.model || r.product_name)}</span>${r.stock_override ? ' <span class="chip bajo">Excepción stock</span>' : ''}${r.status === 'anulada' ? ` <span class="chip void">Anulada</span><div class="small muted">${esc(r.void_reason ?? '')}</div>` : ''}</td><td class="right">${r.qty}</td><td class="right nowrap">${formatCLP(r.unit_price)}</td><td class="right nowrap"><b>${formatCLP(r.total)}</b></td><td>${esc(r.seller_name) || '<span class="muted">—</span>'}</td><td class="right nowrap">${r.status === 'activa' ? `<button class="btn sm" data-fix="${r.id}">Corregir</button> <button class="btn sm danger" data-void="${r.id}">Anular</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}
/** Resumen por tipo de venta: Boleta / F12 / Kiosco. */
function typeSummary(types: TypeStat[]): string {
  const total = sum(types, (t) => t.total);
  return `<div class="grid g3">${SALE_TYPES.map((t) => {
    const x = types.find((y) => y.sale_type === t);
    return `<div class="typecard type-${t}"><div class="row between"><b>${SALE_TYPE_LABEL[t]}</b><span class="small muted">${x ? Math.round((x.total / (total || 1)) * 100) : 0}%</span></div><div class="v">${formatCLP(x?.total ?? 0)}</div><div class="small muted">${x?.units ?? 0} TV · ${x?.ops ?? 0} operaciones${t === 'boleta' ? ' · descuenta stock' : ''}</div></div>`;
  }).join('')}</div>`;
}
function bindSaleActions(host: HTMLElement): void {
  $$<HTMLButtonElement>('[data-void]', host).forEach((b) => {
    b.onclick = async () => {
      const r = await promptBox('Anular venta', 'Motivo de la anulación (queda registrado)', 'Anular venta');
      if (r) await guard(b, async () => { await rpc('voidSale', { id: b.dataset.void ?? '', reason: r }); toast('Venta anulada y stock devuelto', 'ok'); await loadCore(); await render(); });
    };
  });
  $$<HTMLButtonElement>('[data-fix]', host).forEach((b) => {
    b.onclick = async () => {
      const r = await promptBox('Corregir venta (reversión)', 'Motivo de la corrección. Se anulará esta venta y podrás registrar la correcta.', 'Anular y corregir');
      if (!r) return;
      await guard(b, async () => {
        const sale = await rpc('sale', { id: b.dataset.fix ?? '' });
        await rpc('voidSale', { id: sale.id, reason: 'Corrección: ' + r });
        await loadCore();
        const p = byId(sale.product_id);
        if (p) {
          setSaleType(sale.sale_type);
          st.sale = { product: p, token: S.uuid(), prefill: { price: sale.unit_price, qty: sale.qty } };
          toast('Venta anulada. Registra la venta corregida.', 'ok');
          go('vender');
        } else { toast('Venta anulada. El producto ya no está en el catálogo.', 'ok'); await render(); }
      });
    };
  });
}

// ---------- VENTAS DIARIAS ----------
async function vDiarias(host: HTMLElement, tk: number): Promise<void> {
  const day = (st.ui.day ??= todayChile());
  const [s, list] = await Promise.all([stats(day, day), rpc('sales', { from: day, to: day })]);
  if (stale(tk)) return;
  const g = S.goalProgress(sum(s.days, (d) => d.total), st.goals.daily), active = list.filter((x) => x.status === 'activa');
  host.innerHTML = head('Ventas diarias', day === todayChile() ? 'Hoy · se reinicia cada día (America/Santiago); el historial nunca se borra' : formatDay(day), `<input class="inp" type="date" id="dd" value="${day}" max="${todayChile()}" style="width:auto">`) + `
  <div class="grid g4"><div class="card kpi hero"><div class="l">Total vendido</div><div class="v">${formatCLP(g.sold)}</div><div class="s">${st.goals.daily ? `Meta diaria ${formatCLP(g.goal)}` : 'Meta diaria sin definir'}</div></div>
    <div class="card kpi"><div class="l">TV vendidos</div><div class="v">${sum(s.days, (d) => d.units)}</div></div><div class="card kpi"><div class="l">Operaciones</div><div class="v">${sum(s.days, (d) => d.ops)}</div></div>
    <div class="card kpi"><div class="l">Cumplimiento meta</div><div class="v">${pctText(g.pct)}%</div><div class="s">Faltan ${formatCLP(g.remaining)}</div></div></div>
  <div class="card" style="margin-top:14px"><h2>Meta diaria</h2><div class="row between"><span>Vendido <b>${formatCLP(g.sold)}</b></span><span>Pendiente <b>${formatCLP(g.remaining)}</b></span></div>${progressHTML(g, g.reached ? '¡Meta cumplida!' : '')}</div>
  <div class="card" style="margin-top:14px"><h2>Por tipo de venta</h2>${typeSummary(s.types)}</div>
  <div class="grid g2" style="margin-top:14px"><div class="card"><h2>Productos más vendidos</h2>${hbars(S.rankModels(s.models, 8), (r) => r.units, (r) => r.units + ' u.')}</div>
    <div class="card"><h2>Ventas por modelo</h2>${hbars(s.models.slice(0, 8), (r) => r.total, (r) => formatCLP(r.total))}</div></div>
  <div class="card" style="margin-top:14px"><h2>Stock en tienda de lo vendido por boleta</h2>${[...new Set(active.filter((x) => x.sale_type === 'boleta').map((x) => x.product_id))].map(byId).filter((p): p is Product => !!p).map((p) => `<div class="row between" style="padding:5px 0"><span><b class="mono">${esc(p.short_code)}</b> <span class="muted small">${esc(p.model)}</span></span>${stockBadge(p)}</div>`).join('') || '<div class="empty">Sin boletas este día</div>'}</div>
  <div class="card" style="margin-top:14px"><h2>Operaciones del día</h2>${salesTable(list)}</div>`;
  $<HTMLInputElement>('#dd').onchange = (e) => { st.ui.day = (e.target as HTMLInputElement).value || todayChile(); void render(); };
  bindSaleActions(host);
}

// ---------- VENTAS MENSUALES ----------
async function vMensuales(host: HTMLElement, tk: number): Promise<void> {
  const ref = (st.ui.month ??= todayChile().slice(0, 7)), rng = S.monthRange(ref + '-01');
  const s = await stats(rng.from, rng.to);
  if (stale(tk)) return;
  const m = S.monthStats(s.days, st.goals.monthly, rng.from), today = todayChile();
  host.innerHTML = head('Ventas mensuales', 'Cada mes inicia una nueva medición; los meses anteriores siguen disponibles', `<input class="inp" type="month" id="mm" value="${ref}" max="${today.slice(0, 7)}" style="width:auto">`) + `
  <div class="grid g4"><div class="card kpi hero"><div class="l">Total del mes</div><div class="v">${formatCLP(m.total)}</div><div class="s">Meta ${st.goals.monthly ? formatCLP(m.goal) : 'sin definir'}</div></div>
    <div class="card kpi"><div class="l">TV vendidos</div><div class="v">${m.units}</div><div class="s">${m.ops} operaciones</div></div>
    <div class="card kpi"><div class="l">Cumplimiento</div><div class="v">${pctText(m.pct)}%</div><div class="s">Falta ${formatCLP(m.remaining)}</div></div>
    <div class="card kpi"><div class="l">Promedio diario</div><div class="v">${formatCLP(m.avgPerCalendarDay)}</div><div class="s">${m.elapsedDays} días transcurridos · ${formatCLP(m.avgPerSellingDay)} por día con ventas</div></div></div>
  <div class="card" style="margin-top:14px"><h2>Meta mensual</h2><div class="row between"><span>Vendido <b>${formatCLP(m.total)}</b></span><span>Pendiente <b>${formatCLP(m.remaining)}</b></span></div>${progressHTML(m, m.reached ? '¡Meta cumplida!' : '')}</div>
  <div class="card" style="margin-top:14px"><h2>Por tipo de venta</h2>${typeSummary(s.types)}</div>
  <div class="card" style="margin-top:14px"><h2>Ventas por día</h2>${barChart(seriesFor(s.days, rng.from, rng.to, today))}</div>
  <div class="grid g2" style="margin-top:14px"><div class="card"><h2>Mejores días de venta</h2>${m.best.filter((d) => d.total > 0).map((d, i) => `<div class="row between" style="padding:6px 0"><span><b>${i + 1}.</b> ${formatDay(d.day)}</span><span><b>${formatCLP(d.total)}</b> <span class="muted small">${d.units} TV</span></span></div>`).join('') || '<div class="empty">Sin ventas</div>'}</div>
    <div class="card"><h2>Modelos más vendidos</h2>${hbars(S.rankModels(s.models, 8), (r) => r.units, (r) => r.units + ' u. · ' + formatCLP(r.total))}</div></div>`;
  $<HTMLInputElement>('#mm').onchange = (e) => { st.ui.month = (e.target as HTMLInputElement).value || todayChile().slice(0, 7); void render(); };
}

// ---------- METAS ----------
async function vMetas(host: HTMLElement, tk: number): Promise<void> {
  const today = todayChile(), mr = S.monthRange(today);
  const [td, mo] = await Promise.all([stats(today, today), stats(mr.from, mr.to)]);
  if (stale(tk)) return;
  const d = S.goalProgress(sum(td.days, (x) => x.total), st.goals.daily), m = S.goalProgress(sum(mo.days, (x) => x.total), st.goals.monthly);
  const card = (t: string, g: S.GoalProgress): string => `<div class="card"><h2>${t}</h2><div class="kpi"><div class="l">Meta</div><div class="v">${g.goal ? formatCLP(g.goal) : 'Sin definir'}</div></div>${progressHTML(g)}<div class="grid g2" style="margin-top:8px"><div><div class="small muted">Dinero vendido</div><b>${formatCLP(g.sold)}</b></div><div><div class="small muted">Pendiente para la meta</div><b>${formatCLP(g.remaining)}</b></div></div></div>`;
  host.innerHTML = head('Metas', 'Pesos chilenos (CLP)') + `<div class="grid g2">${card('Meta diaria (hoy)', d)}${card('Meta mensual', m)}</div>
    <form class="card stack" id="gf" style="margin-top:14px"><h2>Modificar metas</h2><div class="grid g2"><div><label class="f">Meta diaria (CLP)</label><input class="inp lg" name="d" inputmode="numeric" value="${st.goals.daily ? st.goals.daily.toLocaleString('es-CL') : ''}" placeholder="$0"></div><div><label class="f">Meta mensual (CLP)</label><input class="inp lg" name="m" inputmode="numeric" value="${st.goals.monthly ? st.goals.monthly.toLocaleString('es-CL') : ''}" placeholder="$0"></div></div><button class="btn primary">Guardar metas</button></form>`;
  $$<HTMLInputElement>('#gf .inp').forEach((i) => i.addEventListener('input', () => { const n = parseCLP(i.value); i.value = n ? n.toLocaleString('es-CL') : ''; }));
  $<HTMLFormElement>('#gf').onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    void guard($<HTMLButtonElement>('#gf button'), async () => {
      await rpc('setGoals', { daily: parseCLP(f.get('d')), monthly: parseCLP(f.get('m')) });
      toast('Metas actualizadas', 'ok'); await loadCore(); await render();
    });
  };
}

// ---------- HISTORIAL ----------
const KIND_LABEL: Record<StockMovement['kind'], string> = { inicial: 'Stock inicial', entrada: 'Entrada', salida: 'Salida manual', venta: 'Venta', anulacion_venta: 'Anulación de venta' };
function movementsTable(rows: StockMovement[]): string {
  return rows.length ? `<div class="scroll"><table class="tbl"><thead><tr><th>Fecha y hora</th><th>Producto</th><th>Movimiento</th><th class="right">Cant.</th><th>Nota</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="nowrap">${formatDateTime(r.created_at)}</td><td><b class="mono">${esc(r.short_code)}</b> <span class="muted small">${esc(r.model)}</span></td><td>${KIND_LABEL[r.kind] ?? r.kind}</td><td class="right"><b style="color:${r.qty > 0 ? 'var(--ok)' : 'var(--bad)'}">${r.qty > 0 ? '+' : ''}${r.qty}</b></td><td class="small muted">${esc(r.note)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Sin movimientos</div>';
}
async function vHistorial(host: HTMLElement, tk: number): Promise<void> {
  const tab = st.ui.htab ?? 'ventas', from = st.ui.hfrom ?? S.addDays(todayChile(), -30), to = st.ui.hto ?? todayChile();
  host.innerHTML = head('Historial', 'Trazabilidad completa de operaciones') + `<div class="tabs"><button data-t="ventas" class="${tab === 'ventas' ? 'on' : ''}">Ventas</button><button data-t="stock" class="${tab === 'stock' ? 'on' : ''}">Movimientos de stock</button><button data-t="audit" class="${tab === 'audit' ? 'on' : ''}">Auditoría</button></div>
    <div class="row" style="margin-bottom:12px"><div><label class="f">Desde</label><input class="inp" type="date" id="hf" value="${from}"></div><div><label class="f">Hasta</label><input class="inp" type="date" id="ht" value="${to}"></div></div><div class="card" id="hbody"><div class="empty">Cargando…</div></div>`;
  $$('.tabs button', host).forEach((b) => { b.onclick = () => { st.ui.htab = b.dataset.t as UiState['htab']; void render(); }; });
  $<HTMLInputElement>('#hf').onchange = (e) => { st.ui.hfrom = (e.target as HTMLInputElement).value; void render(); };
  $<HTMLInputElement>('#ht').onchange = (e) => { st.ui.hto = (e.target as HTMLInputElement).value; void render(); };
  let html: string;
  if (tab === 'ventas') html = salesTable(await rpc('sales', { from, to }));
  else if (tab === 'stock') html = movementsTable(await rpc('movements', { from, to }));
  else {
    const rows = await rpc('audit', { from, to });
    html = rows.length ? `<div class="scroll"><table class="tbl"><thead><tr><th>Fecha y hora</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="nowrap">${formatDateTime(r.created_at)}</td><td><span class="chip info">${esc(r.action.replace(/_/g, ' '))}</span></td><td class="small muted mono" style="max-width:420px;overflow-wrap:anywhere">${esc(JSON.stringify(r.detail).slice(0, 240))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Sin registros</div>';
  }
  if (stale(tk)) return;
  $('#hbody').innerHTML = html;
  bindSaleActions(host);
}

// ---------- REPORTES ----------
async function vReportes(host: HTMLElement, tk: number): Promise<void> {
  const f = (st.ui.rep ??= { period: 'mes', date: todayChile(), product: '', model: '', seller: '', dataset: 'ventas', status: 'activa', saleType: '' });
  const rng = S.periodRange(f.period, f.date);
  host.innerHTML = head('Reportes', `${formatDay(rng.from)} → ${formatDay(rng.to)}`, '<button class="btn primary" id="csv">Exportar CSV / Excel</button>') + `<div class="card"><div class="filters" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
    <div><label class="f">Datos</label><select class="inp" id="rd"><option value="ventas">Ventas</option><option value="stock" ${f.dataset === 'stock' ? 'selected' : ''}>Movimientos de stock</option></select></div>
    <div><label class="f">Periodo</label><select class="inp" id="rp">${([['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['anio', 'Año']] as const).map(([v, l]) => `<option value="${v}" ${f.period === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div><label class="f">Fecha de referencia</label><input class="inp" type="date" id="rf" value="${f.date}"></div>
    <div><label class="f">Producto</label><select class="inp" id="rpr"><option value="">Todos</option>${st.products.map((p) => `<option value="${p.id}" ${f.product === p.id ? 'selected' : ''}>${esc(p.short_code)} · ${esc(p.model)}</option>`).join('')}</select></div>
    <div><label class="f">Modelo</label><input class="inp" id="rm" value="${esc(f.model)}" placeholder="Contiene…"></div>
    ${f.dataset === 'ventas' ? `<div><label class="f">Tipo de venta</label><select class="inp" id="rt"><option value="">Todos</option>${SALE_TYPES.map((t) => `<option value="${t}" ${f.saleType === t ? 'selected' : ''}>${SALE_TYPE_LABEL[t]}</option>`).join('')}</select></div>
    <div><label class="f">Vendedor</label><select class="inp" id="rv"><option value="">Todos</option>${st.sellers.map((s) => `<option ${f.seller === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
    <div><label class="f">Estado</label><select class="inp" id="rs"><option value="activa">Solo activas</option><option value="" ${f.status === '' ? 'selected' : ''}>Activas y anuladas</option></select></div>` : ''}</div></div><div class="card" style="margin-top:14px" id="rbody"><div class="empty">Cargando…</div></div>`;
  let modelTimer: ReturnType<typeof setTimeout> | undefined;
  const bind = (id: string, k: keyof ReportFilter, ev: 'change' | 'input' = 'change'): void => {
    const el = $opt<HTMLInputElement | HTMLSelectElement>('#' + id);
    if (!el) return;
    el.addEventListener(ev, () => {
      (f as unknown as Record<string, string>)[k] = el.value;
      if (id === 'rm') { clearTimeout(modelTimer); modelTimer = setTimeout(() => void render(), 500); } else void render();
    });
  };
  ([['rd', 'dataset'], ['rp', 'period'], ['rf', 'date'], ['rpr', 'product'], ['rv', 'seller'], ['rs', 'status'], ['rt', 'saleType']] as const).forEach(([i, k]) => bind(i, k));
  bind('rm', 'model', 'input');
  const nm = S.normText(f.model);
  let exportCsv: () => void;
  if (f.dataset === 'ventas') {
    let rows = await rpc('sales', { from: rng.from, to: rng.to, status: f.status, product: f.product, seller: f.seller, saleType: f.saleType });
    if (nm) rows = rows.filter((r) => S.normText(r.model).includes(nm));
    const cols: S.CsvCol<Sale>[] = [
      { key: (r) => formatDateTime(r.sold_at), label: 'Fecha y hora' }, { key: (r) => SALE_TYPE_LABEL[r.sale_type], label: 'Tipo de venta' },
      { key: 'short_code', label: 'Código corto' }, { key: 'product_name', label: 'Producto' },
      { key: 'model', label: 'Modelo' }, { key: (r) => r.inches ?? '', label: 'Pulgadas' }, { key: 'technology', label: 'Tecnología' }, { key: 'qty', label: 'Cantidad' },
      { key: 'unit_price', label: 'Precio unitario CLP' }, { key: 'total', label: 'Total CLP' }, { key: 'seller_name', label: 'Vendedor' },
      { key: 'status', label: 'Estado' }, { key: 'void_reason', label: 'Motivo anulación' },
    ];
    const act = rows.filter((r) => r.status === 'activa');
    const byM = new Map<string, { short_code: string; model: string; product_name: string; units: number; total: number }>();
    for (const r of act) {
      const e = byM.get(r.short_code) ?? { short_code: r.short_code, model: r.model, product_name: r.product_name, units: 0, total: 0 };
      e.units += r.qty; e.total += r.total; byM.set(r.short_code, e);
    }
    if (stale(tk)) return;
    $('#rbody').innerHTML = `<div class="grid g3" style="margin-bottom:12px"><div class="kpi"><div class="l">Total vendido</div><div class="v">${formatCLP(sum(act, (r) => r.total))}</div></div><div class="kpi"><div class="l">TV vendidos</div><div class="v">${sum(act, (r) => r.qty)}</div></div><div class="kpi"><div class="l">Operaciones</div><div class="v">${act.length}</div></div></div><h2>Por modelo</h2>${hbars([...byM.values()].sort((a, b) => b.total - a.total).slice(0, 10), (r) => r.total, (r) => `${r.units} u. · ${formatCLP(r.total)}`)}<h2 style="margin-top:16px">Detalle (${rows.length})</h2>${salesTable(rows.slice(0, 300))}${rows.length > 300 ? '<p class="small muted">Mostrando 300; el CSV incluye todas.</p>' : ''}`;
    bindSaleActions(host);
    exportCsv = () => {
      if (!rows.length) { toast('No hay datos para exportar', 'err'); return; }
      download(`samsung-stock-ventas-${rng.from}_${rng.to}.csv`, S.toCSV(rows, cols));
      toast('CSV descargado (ábrelo con Excel)', 'ok');
    };
  } else {
    let rows = await rpc('movements', { from: rng.from, to: rng.to, product: f.product });
    if (nm) rows = rows.filter((r) => S.normText(r.model).includes(nm));
    const cols: S.CsvCol<StockMovement>[] = [
      { key: (r) => formatDateTime(r.created_at), label: 'Fecha y hora' }, { key: 'short_code', label: 'Código corto' }, { key: 'name', label: 'Producto' },
      { key: 'model', label: 'Modelo' }, { key: 'kind', label: 'Movimiento' }, { key: 'qty', label: 'Cantidad (con signo)' }, { key: 'note', label: 'Nota' },
    ];
    if (stale(tk)) return;
    $('#rbody').innerHTML = `<h2>${rows.length} movimientos</h2>` + movementsTable(rows.slice(0, 300));
    exportCsv = () => {
      if (!rows.length) { toast('No hay datos para exportar', 'err'); return; }
      download(`samsung-stock-stock-${rng.from}_${rng.to}.csv`, S.toCSV(rows, cols));
      toast('CSV descargado (ábrelo con Excel)', 'ok');
    };
  }
  $('#csv').onclick = () => exportCsv();
}

// ---------- CONFIGURACIÓN ----------
async function vConfig(host: HTMLElement): Promise<void> {
  host.innerHTML = head('Configuración') + `<div class="grid g2"><form class="card stack" id="nf"><h2>Este dispositivo</h2><div><label class="f">Nombre del vendedor (aparece en las ventas; opcional)</label><input class="inp" name="n" list="sellers2" value="${esc(getSeller())}" maxlength="80"><datalist id="sellers2">${st.sellers.map((s) => `<option>${esc(s)}</option>`).join('')}</datalist></div><div class="row"><button class="btn primary">Guardar nombre</button><button type="button" class="btn" id="lo">Cerrar sesión</button></div></form>
    <div class="card stack"><h2>Sistema</h2><div class="small">Zona horaria: <b>America/Santiago</b><br>Moneda: <b>Peso chileno (CLP)</b><br>Hora actual en Chile: <b>${formatDateTime(new Date())}</b></div><p class="small muted">Los datos se guardan en Neon (PostgreSQL) y la app los vuelve a consultar cada 15 segundos, así los demás dispositivos ven los cambios.</p></div></div>
    <div class="card stack" style="margin-top:14px"><h2>Importar catálogo desde CSV</h2><p class="small muted">Columnas: ${S.CATALOG_COLS.join(', ')}. Lo que falte o sea ilegible se importa vacío y se marca “Revisar datos”; nada se completa automáticamente.</p><div class="row"><input type="file" id="csvf" accept=".csv,text/csv"><button class="btn" id="tpl">Descargar plantilla</button></div><div id="imp"></div></div>`;
  $('#lo').onclick = () => void logout();
  $<HTMLFormElement>('#nf').onsubmit = (e) => {
    e.preventDefault();
    setSeller(String(new FormData(e.target as HTMLFormElement).get('n') ?? ''));
    toast('Nombre guardado en este dispositivo', 'ok');
    shell(); void render();
  };
  $('#tpl').onclick = () => download('plantilla-catalogo.csv', '﻿' + S.CATALOG_COLS.join(';') + '\r\n');
  $<HTMLInputElement>('#csvf').onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const { items, errors } = S.parseCatalogCSV(await file.text()), box = $('#imp');
    box.innerHTML = `${errors.map((x) => `<div class="warnbox" style="margin-bottom:6px">${esc(x)}</div>`).join('')}${items.length ? `<p><b>${items.length}</b> productos listos · <b>${items.filter((i) => i.needs_review).length}</b> con datos por revisar</p><div class="scroll" style="max-height:260px"><table class="tbl"><tbody>${items.slice(0, 60).map((i) => `<tr><td class="mono"><b>${esc(i.short_code)}</b></td><td>${esc(i.model)}</td><td>${i.inches ?? '?'}"</td><td>${i.needs_review ? `<span class="chip rev">${esc(i.review_note)}</span>` : '<span class="chip ok">OK</span>'}</td></tr>`).join('')}</tbody></table></div><button class="btn primary" id="doimp">Importar ${items.length} productos</button><div id="impres"></div>` : ''}`;
    const btn = $opt<HTMLButtonElement>('#doimp');
    if (btn) btn.onclick = () => void guard(btn, () => importItems(items));
  };
}
async function importItems(items: CatalogItem[]): Promise<void> {
  let ok = 0;
  const bad: string[] = [];
  for (const { initial_stock, ...product } of items) {
    try {
      await rpc('createProduct', { product, initialStock: initial_stock, stockNote: 'Importación de catálogo' });
      ok++;
    } catch (e) { bad.push(`${product.short_code}: ${cleanErr(e)}`); }
  }
  await loadCore();
  $('#impres').innerHTML = `<div class="okbox" style="margin-top:8px">${ok} productos importados.</div>${bad.map((x) => `<div class="errbox" style="margin-top:6px">${esc(x)}</div>`).join('')}`;
}

const VIEWS: Record<RouteId, View> = {
  inicio: vInicio, stock: vStock, vender: vVender, diarias: vDiarias,
  mensuales: vMensuales, metas: vMetas, historial: vHistorial, reportes: vReportes, config: vConfig,
};

declare global { interface Window { __SS?: unknown } }
window.__SS = { st, handleScan }; // útil para depuración y pruebas
void boot();
