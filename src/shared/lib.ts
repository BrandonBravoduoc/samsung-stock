/* SAMSUNG STOCK - lógica pura (sin dependencias). Se usa en el navegador y en las pruebas. */
import type { CatalogItem, DayStat, ModelStat, Product } from './types';

export const TZ = 'America/Santiago';

// ---------- Dinero (CLP, enteros) ----------
const clpFmt = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
export const formatCLP = (n: number | string | null | undefined): string => clpFmt.format(Math.round(Number(n) || 0));
export const parseCLP = (s: unknown): number => {
  const d = String(s ?? '').replace(/[^\d]/g, '');
  return d ? parseInt(d, 10) : 0;
};

// ---------- Fechas (siempre America/Santiago) ----------
export interface DateRange { from: string; to: string }
export type Period = 'dia' | 'semana' | 'mes' | 'anio';

const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
export const todayChile = (d?: Date): string => ymdFmt.format(d ?? new Date());
const pad = (n: number): string => String(n).padStart(2, '0');
const ymdParts = (ymd: string): [number, number, number] => {
  const [y, m, d] = ymd.split('-').map(Number);
  return [y ?? 0, m ?? 1, d ?? 1];
};
export const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const monthRange = (ymd: string): DateRange & { days: number } => {
  const [y, m] = ymdParts(ymd);
  const days = daysInMonth(y, m);
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(days)}`, days };
};
export const addDays = (ymd: string, n: number): string => {
  const [y, m, d] = ymdParts(ymd);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
};
/** Semana de lunes a domingo. */
export const weekRange = (ymd: string): DateRange => {
  const [y, m, d] = ymdParts(ymd);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  const from = addDays(ymd, -dow);
  return { from, to: addDays(from, 6) };
};
export const yearRange = (ymd: string): DateRange => {
  const y = ymd.slice(0, 4);
  return { from: `${y}-01-01`, to: `${y}-12-31` };
};
export const periodRange = (period: Period, ymd: string): DateRange =>
  period === 'dia' ? { from: ymd, to: ymd } :
  period === 'semana' ? weekRange(ymd) :
  period === 'mes' ? monthRange(ymd) : yearRange(ymd);

const dtFmt = new Intl.DateTimeFormat('es-CL', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const formatDateTime = (iso: string | Date): string => dtFmt.format(new Date(iso)).replace(',', '');
const dateFmt = new Intl.DateTimeFormat('es-CL', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short' });
export const formatDay = (ymd: string): string => {
  const [y, m, d] = ymdParts(ymd);
  return dateFmt.format(new Date(Date.UTC(y, m - 1, d)));
};

// ---------- Metas ----------
export interface GoalProgress { sold: number; goal: number; pct: number; remaining: number; surplus: number; reached: boolean }
export function goalProgress(soldIn: unknown, goalIn: unknown): GoalProgress {
  const sold = Number(soldIn) || 0, goal = Number(goalIn) || 0;
  const pct = goal > 0 ? (sold / goal) * 100 : 0;
  return { sold, goal, pct, remaining: Math.max(0, goal - sold), surplus: Math.max(0, sold - goal), reached: goal > 0 && sold >= goal };
}

// ---------- Stock ----------
export type StockStatus = 'sin' | 'bajo' | 'ok';
export const stockStatus = (stock: number, threshold?: number | null): StockStatus =>
  stock <= 0 ? 'sin' : stock <= (threshold ?? 2) ? 'bajo' : 'ok';
export const computeStock = (m: { inicial?: number; entradas?: number; salidas?: number; ventas?: number }): number =>
  (m.inicial ?? 0) + (m.entradas ?? 0) - (m.salidas ?? 0) - (m.ventas ?? 0);

// ---------- Búsqueda y agrupación ----------
type Searchable = Pick<Product, 'id' | 'short_code' | 'model' | 'name' | 'upc' | 'inches' | 'technology' | 'stock' | 'low_stock_threshold'> & { category?: Product['category'] };
type Groupable = Pick<Product, 'model' | 'name' | 'inches'>;

export const normText = (s: unknown): string =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function groupByInches<T extends Groupable>(products: T[]): { inches: number; items: T[] }[] {
  const map = new Map<number, T[]>();
  for (const p of products) {
    const k = p.inches ?? 0; // 0 = sin pulgadas (revisar)
    const list = map.get(k);
    if (list) list.push(p); else map.set(k, [p]);
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] || 1e9) - (b[0] || 1e9))
    .map(([inches, items]) => ({
      inches,
      items: items.sort((a, b) => normText(a.model).localeCompare(normText(b.model)) || normText(a.name).localeCompare(normText(b.name))),
    }));
}

export interface ProductFilter { q?: string; tech?: string; model?: string; inches?: string; stock?: '' | 'sin' | 'bajo'; category?: '' | 'tv' | 'audio' }
export function filterProducts<T extends Searchable>(products: T[], f: ProductFilter = {}): T[] {
  const { q = '', tech = '', model = '', inches = '', stock = '', category = '' } = f;
  const nq = normText(q), nm = normText(model);
  return products.filter((p) => {
    if (category && (p.category ?? 'tv') !== category) return false;
    if (tech && p.technology !== tech) return false;
    if (inches !== '' && String(p.inches ?? 0) !== String(inches)) return false;
    if (nm && !normText(p.model).includes(nm)) return false;
    if (stock === 'sin' && p.stock > 0) return false;
    if (stock === 'bajo' && stockStatus(p.stock, p.low_stock_threshold) !== 'bajo') return false;
    if (nq) {
      const hay = [p.short_code, p.model, p.name, p.upc].map(normText).join(' ');
      if (!nq.split(/\s+/).every((t) => hay.includes(t))) return false;
    }
    return true;
  });
}

// UPC-A (12) y EAN-13 con cero inicial son el mismo código
const stripZeros = (s: string): string => s.replace(/^0+/, '');
export const upcEquivalent = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && stripZeros(a) === stripZeros(b);

/** Búsqueda rápida: coincidencia exacta (código corto / UPC) primero. */
export function searchProducts<T extends Searchable>(products: T[], q: string): T[] {
  const nq = normText(q);
  if (!nq) return [];
  const digits = nq.replace(/\D/g, '');
  const exact = products.filter((p) => normText(p.short_code) === nq || (!!p.upc && (p.upc === nq || (!!digits && upcEquivalent(p.upc, digits)))));
  const ex = new Set(exact.map((p) => p.id));
  return exact.concat(filterProducts(products, { q }).filter((p) => !ex.has(p.id)));
}

export function matchScan<T extends Searchable>(products: T[], text: string): T | null {
  const t = String(text || '').trim();
  if (!t) return null;
  const digits = t.replace(/\D/g, '');
  return products.find((p) => !!p.upc && !!digits && upcEquivalent(p.upc, digits)) ??
    products.find((p) => normText(p.short_code) === normText(t)) ?? null;
}

// ---------- Códigos de barras (a partir del UPC exacto) ----------
/** Dígito verificador GS1 (mod 10) sobre el cuerpo sin dígito verificador. */
export function checkDigit(body: string): number {
  let sum = 0;
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = 4 - w) sum += Number(body[i]) * w;
  return (10 - (sum % 10)) % 10;
}
export const validCheckDigit = (code: string): boolean =>
  /^\d{8}$|^\d{12,14}$/.test(code) && checkDigit(code.slice(0, -1)) === Number(code.slice(-1));
export const isSupportedUPC = (c: string | null | undefined): boolean => /^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(c ?? '');

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
const ITF = ['00110', '10001', '01001', '11000', '00101', '10100', '01100', '00011', '10010', '01010'];
const at = (arr: string[], digit: string | undefined): string => arr[Number(digit)] ?? '';

function ean13Bits(d13: string): string {
  const par = at(PARITY, d13[0]);
  let bits = '101';
  for (let i = 0; i < 6; i++) bits += at(par[i] === 'L' ? L : G, d13[i + 1]);
  bits += '01010';
  for (let i = 7; i < 13; i++) bits += at(R, d13[i]);
  return bits + '101';
}
function ean8Bits(d8: string): string {
  let bits = '101';
  for (let i = 0; i < 4; i++) bits += at(L, d8[i]);
  bits += '01010';
  for (let i = 4; i < 8; i++) bits += at(R, d8[i]);
  return bits + '101';
}
function itf14Bits(d14: string): string {
  let bits = '1010';
  for (let i = 0; i < 14; i += 2) {
    const a = at(ITF, d14[i]), b = at(ITF, d14[i + 1]);
    for (let k = 0; k < 5; k++) bits += (a[k] === '1' ? '111' : '1') + (b[k] === '1' ? '000' : '0');
  }
  return bits + '11101';
}

export type BarcodeType = 'UPC-A' | 'EAN-13' | 'EAN-8' | 'ITF-14';
/** Devuelve { type, bits } o null si el UPC no es un formato soportado. */
export function barcodeBits(codeIn: string | null | undefined): { type: BarcodeType; bits: string } | null {
  const code = String(codeIn ?? '');
  if (/^\d{12}$/.test(code)) return { type: 'UPC-A', bits: ean13Bits('0' + code) };
  if (/^\d{13}$/.test(code)) return { type: 'EAN-13', bits: ean13Bits(code) };
  if (/^\d{8}$/.test(code)) return { type: 'EAN-8', bits: ean8Bits(code) };
  if (/^\d{14}$/.test(code)) return { type: 'ITF-14', bits: itf14Bits(code) };
  return null;
}
export function barcodeSVG(code: string | null | undefined, { height = 70, module = 2, text = true } = {}): string {
  const b = barcodeBits(code);
  if (!b || !code) return '';
  const quiet = 10, w = (b.bits.length + quiet * 2) * module, th = text ? 16 : 0;
  let rects = '', i = 0;
  while (i < b.bits.length) {
    if (b.bits[i] === '1') {
      let j = i;
      while (j < b.bits.length && b.bits[j] === '1') j++;
      rects += `<rect x="${(i + quiet) * module}" y="0" width="${(j - i) * module}" height="${height}"/>`;
      i = j;
    } else i++;
  }
  const label = text ? `<text x="${w / 2}" y="${height + 13}" text-anchor="middle" font-family="monospace" font-size="13" letter-spacing="2" fill="#000">${code}</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${height + th}" width="${w}" height="${height + th}" role="img" aria-label="Código de barras ${b.type} ${code}"><rect width="${w}" height="${height + th}" fill="#fff"/><g fill="#000">${rects}</g>${label}</svg>`;
}

// ---------- Precios de Falabella ----------
export interface PriceInfo {
  /** Precio más bajo disponible (con CMR si existe). */
  best: number;
  /** Descuento del mejor precio frente al precio normal, en % entero (0 si no hay). */
  discountPct: number;
  /** La oferta ya venció (offer_until es anterior a hoy en Chile). */
  expired: boolean;
}
export function priceInfo(p: Pick<Product, 'price' | 'cmr_price' | 'normal_price' | 'offer_until'>, today = todayChile()): PriceInfo {
  const candidates = [p.price, p.cmr_price].filter((x): x is number => !!x && x > 0);
  const best = candidates.length ? Math.min(...candidates) : 0;
  const discountPct = p.normal_price && best && best < p.normal_price ? Math.round((1 - best / p.normal_price) * 100) : 0;
  return { best, discountPct, expired: !!p.offer_until && p.offer_until < today };
}
/** "2026-12-15" -> "15/12/2026" */
export const formatYmd = (ymd: string | null | undefined): string => {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
};

// ---------- Estadísticas ----------
export function rankModels<T extends Pick<ModelStat, 'units' | 'total'>>(rows: T[], n = 5): T[] {
  return rows.slice().sort((a, b) => b.units - a.units || b.total - a.total).slice(0, n);
}
export interface MonthStats extends GoalProgress {
  total: number; units: number; ops: number;
  avgPerCalendarDay: number; avgPerSellingDay: number;
  elapsedDays: number; daysInMonth: number; best: DayStat[];
}
export function monthStats(days: DayStat[], goal: number, ymd: string): MonthStats {
  const rng = monthRange(ymd);
  const total = days.reduce((s, d) => s + Number(d.total), 0);
  const units = days.reduce((s, d) => s + Number(d.units), 0);
  const ops = days.reduce((s, d) => s + Number(d.ops), 0);
  const today = todayChile();
  let elapsed = rng.days;
  if (today >= rng.from && today <= rng.to) elapsed = Number(today.slice(8));
  else if (today < rng.from) elapsed = 0;
  const withSales = days.filter((d) => Number(d.total) > 0).length;
  return {
    total, units, ops, ...goalProgress(total, goal),
    avgPerCalendarDay: elapsed ? total / elapsed : 0,
    avgPerSellingDay: withSales ? total / withSales : 0,
    elapsedDays: elapsed, daysInMonth: rng.days,
    best: days.slice().sort((a, b) => Number(b.total) - Number(a.total)).slice(0, 5),
  };
}

// ---------- CSV ----------
export interface CsvCol<T> { key: (keyof T & string) | ((r: T) => unknown); label: string }
/** Separador ';' y BOM para que Excel en Chile lo abra directo. */
export function toCSV<T>(rows: T[], cols: CsvCol<T>[]): string {
  const esc = (v: unknown): string => {
    const s = v == null ? '' : String(v);
    return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const cell = (r: T, c: CsvCol<T>): unknown => (typeof c.key === 'function' ? c.key(r) : r[c.key]);
  return '﻿' + [cols.map((c) => esc(c.label)).join(';')]
    .concat(rows.map((r) => cols.map((c) => esc(cell(r, c))).join(';'))).join('\r\n');
}
export function parseCSV(textIn: string): string[][] {
  const text = String(textIn).replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] ?? '';
  const sep = (first.match(/;/g) ?? []).length >= (first.match(/,/g) ?? []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

export const CATALOG_COLS = ['codigo_corto', 'nombre', 'modelo', 'upc', 'pulgadas', 'tecnologia', 'precio', 'stock_inicial',
  'categoria', 'precio_cmr', 'precio_normal', 'oferta_hasta', 'url_falabella', 'vendedor'] as const;

/** Acepta "15/12/2026" o "2026-12-15" y devuelve AAAA-MM-DD (o null si no es una fecha válida). */
export function parseDate(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return t;
  m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (!m) return null;
  const [, d, mo, y] = m;
  return `${y}-${pad(Number(mo))}-${pad(Number(d))}`;
}
export const isFalabellaUrl = (u: string | null | undefined): boolean => /^https:\/\/www\.falabella\.com\//.test(u ?? '');
type CatalogCol = (typeof CATALOG_COLS)[number];

/** Importa catálogo: NUNCA completa datos faltantes; los marca para revisión manual. */
export function parseCatalogCSV(text: string): { items: CatalogItem[]; errors: string[] } {
  const rows = parseCSV(text);
  const header = rows[0];
  if (!header) return { items: [], errors: ['El archivo está vacío'] };
  const head = header.map((h) => normText(h).replace(/\s+/g, '_'));
  const idx = Object.fromEntries(CATALOG_COLS.map((c) => [c, head.indexOf(c)])) as Record<CatalogCol, number>;
  const errors: string[] = [];
  if (idx.codigo_corto < 0) return { items: [], errors: ['Falta la columna "codigo_corto"'] };
  const seen = new Set<string>(), items: CatalogItem[] = [];
  rows.slice(1).forEach((r, i) => {
    const g = (c: CatalogCol): string => (idx[c] >= 0 ? (r[idx[c]] ?? '').trim() : '');
    const line = i + 2, short_code = g('codigo_corto');
    if (!short_code) { errors.push(`Fila ${line}: sin código corto, se omite`); return; }
    if (seen.has(short_code.toLowerCase())) { errors.push(`Fila ${line}: código corto repetido (${short_code}), se omite`); return; }
    seen.add(short_code.toLowerCase());
    const upc = g('upc').replace(/\s/g, '');
    const inchesRaw = g('pulgadas').replace(/[^\d]/g, '');
    const notes: string[] = [];
    if (!g('nombre')) notes.push('falta nombre');
    if (!g('modelo')) notes.push('falta modelo');
    if (!upc) notes.push('falta UPC');
    else if (!isSupportedUPC(upc)) notes.push('UPC con formato no válido');
    else if (!validCheckDigit(upc)) notes.push('dígito verificador del UPC no coincide');
    const category = /audio|barra|soundbar|parlante/i.test(g('categoria')) ? 'audio' : 'tv';
    if (!inchesRaw && category === 'tv') notes.push('faltan pulgadas');
    const url = g('url_falabella');
    if (url && !isFalabellaUrl(url)) notes.push('enlace de Falabella no válido');
    const offerRaw = g('oferta_hasta'), offer = offerRaw ? parseDate(offerRaw) : null;
    if (offerRaw && !offer) notes.push('fecha de oferta no válida');
    if (!g('tecnologia')) notes.push('falta tecnología');
    const stockRaw = g('stock_inicial').replace(/[^\d]/g, '');
    items.push({
      short_code, name: g('nombre'), model: g('modelo'),
      upc: upc && isSupportedUPC(upc) ? upc : null,
      inches: inchesRaw ? parseInt(inchesRaw, 10) : null,
      technology: g('tecnologia'), price: parseCLP(g('precio')),
      low_stock_threshold: 2,
      category,
      cmr_price: parseCLP(g('precio_cmr')) || null,
      normal_price: parseCLP(g('precio_normal')) || null,
      offer_until: offer,
      falabella_url: url && isFalabellaUrl(url) ? url : null,
      seller: g('vendedor'),
      prices_checked_at: null,
      initial_stock: stockRaw ? parseInt(stockRaw, 10) : 0,
      needs_review: notes.length > 0, review_note: notes.join('; '),
    });
  });
  return { items, errors };
}

/** crypto.randomUUID solo existe con HTTPS o localhost; si no, se usa un respaldo. */
export const uuid = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 3) | 8).toString(16);
    });
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c] ?? c);
