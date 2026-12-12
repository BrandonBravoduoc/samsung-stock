/* Utilidades de interfaz: selección de elementos, avisos, diálogos, íconos y gráficos. */
import { esc, formatCLP, stockStatus, type GoalProgress } from '../shared/lib';
import type { Product } from '../shared/types';
import { ApiError } from './api';

/** Busca un elemento que debe existir (lanza error si no está). */
export function $<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`Elemento no encontrado: ${sel}`);
  return el;
}
/** Busca un elemento que puede no existir. */
export const $opt = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T | null =>
  root.querySelector<T>(sel);
export const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] =>
  [...root.querySelectorAll<T>(sel)];

// ---------- avisos ----------
export function toast(msg: string, kind: '' | 'ok' | 'err' = ''): void {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' ? 6000 : 3200);
}

export function cleanErr(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  const m = String((e as Error | undefined)?.message ?? e ?? 'Error desconocido');
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión con el servidor. Revisa tu internet y vuelve a intentar.';
  const mm = m.match(/^[A-Z_]{4,}: (.*)$/s);
  return mm?.[1] ?? m;
}
export const errCode = (e: unknown): string => (e instanceof ApiError ? e.code : '');

// ---------- diálogos ----------
let afterAnyModalClose: (() => void) | null = null;
/** Acción que se ejecuta cuando se cierra el último diálogo abierto (p. ej. redibujar si llegaron datos nuevos). */
export const setAfterModalClose = (fn: () => void): void => { afterAnyModalClose = fn; };

export interface ModalHandle { d: HTMLDialogElement; close: () => void }
export function modal(
  html: string,
  opts: { wide?: boolean; onMount?: (d: HTMLDialogElement, close: () => void) => void; onClose?: () => void } = {},
): ModalHandle {
  const d = document.createElement('dialog');
  if (opts.wide) d.className = 'wide';
  d.innerHTML = html;
  document.body.appendChild(d);
  const close = (): void => { try { d.close(); } catch { /* ya cerrado */ } };
  d.addEventListener('close', () => {
    d.remove();
    opts.onClose?.();
    if (!$opt('dialog[open]')) afterAnyModalClose?.();
  });
  $$('[data-close]', d).forEach((b) => b.addEventListener('click', close));
  d.addEventListener('click', (e) => { if (e.target === d) close(); });
  d.showModal();
  opts.onMount?.(d, close);
  return { d, close };
}
export const mHead = (t: string): string =>
  `<div class="mh"><h2>${esc(t)}</h2><button class="xbtn" data-close aria-label="Cerrar">✕</button></div>`;

export function confirmBox(title: string, text: string, okLabel = 'Confirmar', danger = false): Promise<boolean> {
  return new Promise((res) => {
    let done = false;
    modal(`${mHead(title)}<div class="mb"><p>${text}</p></div><div class="mf"><button class="btn" data-close>Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" id="ok">${esc(okLabel)}</button></div>`, {
      onMount: (d, close) => $('#ok', d).addEventListener('click', () => { done = true; res(true); close(); }),
      onClose: () => { if (!done) res(false); },
    });
  });
}

export function promptBox(title: string, label: string, okLabel = 'Aceptar', { required = true, type = 'text' } = {}): Promise<string | null> {
  return new Promise((res) => {
    let done = false;
    modal(`${mHead(title)}<div class="mb"><label class="f">${esc(label)}</label><input class="inp" id="pv" type="${type}" autocomplete="off"></div><div class="mf"><button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">${esc(okLabel)}</button></div>`, {
      onMount: (d, close) => {
        const input = $<HTMLInputElement>('#pv', d);
        const go = (): void => {
          const v = input.value.trim();
          if (required && v.length < 3) { input.focus(); return; }
          done = true; res(v); close();
        };
        $('#ok', d).addEventListener('click', go);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        input.focus();
      },
      onClose: () => { if (!done) res(null); },
    });
  });
}

/** Ejecuta una acción deshabilitando el botón y mostrando el error como aviso. */
export async function guard<T>(btn: HTMLButtonElement | null, fn: () => Promise<T>): Promise<T | undefined> {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { toast(cleanErr(e), 'err'); return undefined; } finally { if (btn) btn.disabled = false; }
}

export function download(name: string, text: string, mime = 'text/csv;charset=utf-8'): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- chips de stock y barras de progreso ----------
const CHIPS = {
  ok: '<span class="chip ok">Disponible</span>',
  bajo: '<span class="chip bajo">Stock bajo</span>',
  sin: '<span class="chip sin">Sin stock</span>',
} as const;
export const stockChip = (p: Pick<Product, 'stock' | 'low_stock_threshold'>): string => CHIPS[stockStatus(p.stock, p.low_stock_threshold)];
export const stockBadge = (p: Pick<Product, 'stock' | 'low_stock_threshold'>): string => `${stockChip(p)} <b>${p.stock}</b>`;
export const pctText = (n: number): string => n.toFixed(1).replace('.', ',');
export const progressHTML = (g: GoalProgress, label = ''): string =>
  `<div class="bar ${g.reached ? 'done' : ''}"><i style="width:${Math.min(100, g.pct).toFixed(1)}%"></i></div>
   <div class="row between small"><b>${pctText(g.pct)}%</b><span>${label}</span></div>`;

// ---------- íconos ----------
const ICON = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a1 1 0 0 0 1 .8h9.1a1 1 0 0 0 1-.8L21 7H6"/>',
  tv: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  day: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
  month: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
  goal: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  hist: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/>',
  rep: '<path d="M6 2h9l5 5v15H6zM14 2v6h6M9 13h8M9 17h8"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.3l2-1.5-2-3.4-2.3 1a7 7 0 0 0-2.2-1.3L14 3h-4l-.4 2.5a7 7 0 0 0-2.2 1.3l-2.3-1-2 3.4 2 1.5a7 7 0 0 0 0 2.6l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 2.2 1.3L10 21h4l.4-2.5a7 7 0 0 0 2.2-1.3l2.3 1 2-3.4-2-1.5c.1-.4.1-.9.1-1.3z"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10"/>',
} as const;
export type IconName = keyof typeof ICON;
export const ico = (n: IconName, size?: number): string =>
  `<svg viewBox="0 0 24 24"${size ? ` width="${size}" height="${size}"` : ''} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

// ---------- gráficos ----------
export interface BarDatum { label: string; short: string; value: number; hi?: boolean }
export function barChart(data: BarDatum[], { h = 170, fmt = formatCLP }: { h?: number; fmt?: (n: number) => string } = {}): string {
  if (!data.length) return '<div class="empty">Sin datos</div>';
  const n = data.length, W = 360, slot = W / n, bw = Math.max(4, slot * 0.68);
  const max = Math.max(...data.map((d) => d.value), 1), every = n > 16 ? 5 : 1;
  const bars = data.map((d, i) => {
    const bh = d.value > 0 ? Math.max(4, (d.value / max) * (h - 34)) : 2, x = i * slot + (slot - bw) / 2, show = i % every === 0 || i === n - 1;
    return `<g><title>${esc(d.label)}: ${esc(fmt(d.value))}</title><rect x="${x.toFixed(1)}" y="${(h - 20 - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${d.hi ? 'var(--blue2)' : 'var(--blue)'}" opacity="${d.value ? 1 : 0.25}"/>${show ? `<text x="${(x + bw / 2).toFixed(1)}" y="${h - 6}" text-anchor="middle" font-size="9.5" fill="var(--muted)">${esc(d.short)}</text>` : ''}</g>`;
  }).join('');
  const top = Math.max(...data.map((d) => d.value));
  return `<svg viewBox="0 0 ${W} ${h}" width="100%" role="img" aria-label="Gráfico de ventas; máximo ${esc(fmt(top))}">${bars}</svg><div class="small muted">Máximo del periodo: ${esc(fmt(top))}</div>`;
}

export function hbars<T extends { short_code: string; model?: string; product_name?: string }>(
  rows: T[], value: (r: T) => number, fmt: (r: T) => string,
): string {
  if (!rows.length) return '<div class="empty">Sin ventas en este periodo</div>';
  const max = Math.max(...rows.map(value), 1);
  return rows.map((r) => `<div class="hbar"><div><b class="mono">${esc(r.short_code)}</b> <span class="muted small">${esc(r.model || r.product_name)}</span></div><div class="t"><i style="width:${(value(r) / max * 100).toFixed(1)}%"></i></div><div class="right nowrap small"><b>${esc(fmt(r))}</b></div></div>`).join('');
}
