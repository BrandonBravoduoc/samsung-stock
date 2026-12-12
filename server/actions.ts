/* Acciones de la API: validan los parámetros y consultan la base. */
import { z } from 'zod';
import type { Db } from './db.js';
import type {
  Action, AuditEntry, DayStat, Goals, ModelStat, Params, Product, ProductInput, Result, Sale, StockMovement, TypeStat,
} from '../src/shared/types.js';

// ---------- validación ----------
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'fecha no válida');
const id = z.string().uuid('identificador no válido');
const clp = z.number().int().min(0).max(999_999_999_999);
const empty = z.object({}).strict();

const productInput = z.object({
  short_code: z.string().trim().min(1, 'el código corto es obligatorio').max(60),
  name: z.string().trim().max(200),
  model: z.string().trim().max(100),
  upc: z.string().regex(/^(\d{8}|\d{12,14})$/, 'el UPC debe tener 8, 12, 13 o 14 dígitos').nullable(),
  inches: z.number().int().positive().max(200).nullable(),
  technology: z.string().trim().max(60),
  price: clp,
  low_stock_threshold: z.number().int().min(0).max(1000),
  needs_review: z.boolean(),
  review_note: z.string().trim().max(500),
  category: z.enum(['tv', 'audio']),
  cmr_price: clp.min(1).nullable(),
  normal_price: clp.min(1).nullable(),
  offer_until: ymd.nullable(),
  falabella_url: z.string().trim().max(500).regex(/^https:\/\/www\.falabella\.com\//, 'el enlace debe ser de www.falabella.com').nullable(),
  seller: z.string().trim().max(60),
  prices_checked_at: ymd.nullable(),
});

export const schemas = {
  login: z.object({ pin: z.string().max(20) }),
  logout: empty,
  session: empty,
  core: empty,
  stats: z.object({ from: ymd, to: ymd }),
  sales: z.object({
    from: ymd, to: ymd,
    status: z.enum(['activa', 'anulada', '']).optional(),
    product: id.or(z.literal('')).optional(),
    seller: z.string().max(80).optional(),
    saleType: z.enum(['boleta', 'f12', 'kiosco', '']).optional(),
  }),
  sale: z.object({ id }),
  movements: z.object({ from: ymd, to: ymd, product: id.or(z.literal('')).optional() }),
  audit: z.object({ from: ymd, to: ymd }),
  createProduct: z.object({ product: productInput, initialStock: z.number().int().min(0).max(100_000).optional(), stockNote: z.string().max(200).optional() }),
  updateProduct: z.object({ id, product: productInput }),
  deleteProduct: z.object({ id }),
  adjustStock: z.object({ product: id, kind: z.enum(['inicial', 'entrada', 'salida']), qty: z.number().int().min(1).max(100_000), note: z.string().max(300) }),
  setStocks: z.object({
    items: z.array(z.object({ product: id, expected: z.number().int(), target: z.number().int().min(0, 'el stock no puede ser negativo').max(100_000) })).min(1).max(500),
    note: z.string().trim().max(300),
  }),
  registerSale: z.object({
    product: id, qty: z.number().int().min(1).max(1000), price: clp.min(1), token: id,
    seller: z.string().trim().max(80), allowNegative: z.boolean(),
    saleType: z.enum(['boleta', 'f12', 'kiosco'], { message: 'elige Boleta, F12 o Kiosco' }),
  }),
  voidSale: z.object({ id, reason: z.string().trim().min(3, 'indica el motivo').max(300) }),
  setGoals: z.object({ daily: clp, monthly: clp }),
} satisfies Record<Action, z.ZodType>;

// ---------- columnas con tipos ya convertidos (numeric -> número, date -> texto) ----------
const PRODUCT_COLS = `id::text, short_code, name, model, upc, inches, technology, price::float8 as price,
  low_stock_threshold, needs_review, review_note, category, cmr_price::float8 as cmr_price,
  normal_price::float8 as normal_price, offer_until::text as offer_until, falabella_url, seller,
  prices_checked_at::text as prices_checked_at, active, stock, created_at, updated_at`;
const SALE_COLS = `id::text, client_token::text, product_id::text, short_code, product_name, model, inches, technology,
  qty, unit_price::float8 as unit_price, total::float8 as total, seller_name, sold_at, sale_date::text as sale_date,
  status, stock_override, sale_type, voided_at, void_reason`;
/** Columnas editables de products, en el mismo orden que productValues(). */
const PRODUCT_FIELDS = ['short_code', 'name', 'model', 'upc', 'inches', 'technology', 'price', 'low_stock_threshold', 'needs_review',
  'review_note', 'category', 'cmr_price', 'normal_price', 'offer_until', 'falabella_url', 'seller', 'prices_checked_at'] as const;
const productValues = (p: ProductInput): unknown[] => PRODUCT_FIELDS.map((f) => p[f]);
/** Filtra timestamps por día calendario de Chile. */
const chileDay = (col: string): string => `(${col} at time zone 'America/Santiago')::date`;

const one = <T>(rows: T[]): T => {
  const r = rows[0];
  if (!r) throw new BusinessError('NO_ENCONTRADO', 'No se encontró el registro');
  return r;
};

export class BusinessError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}

type Impl = { [A in Action]: (db: Db, p: Params<A>) => Promise<Result<A>> };

export const actions: Omit<Impl, 'login' | 'logout' | 'session'> = {
  async core(db) {
    const [products, settings, sellers] = await Promise.all([
      db.query<Product>(`select ${PRODUCT_COLS} from products_stock where active order by category desc, inches nulls last, model`),
      db.query<{ key: string; value: number }>(`select key, value::float8 as value from settings`),
      db.query<{ seller_name: string }>(`select distinct seller_name from sales where seller_name <> '' order by seller_name`),
    ]);
    const goals: Goals = { daily: 0, monthly: 0 };
    for (const s of settings) {
      if (s.key === 'daily_goal') goals.daily = s.value;
      if (s.key === 'monthly_goal') goals.monthly = s.value;
    }
    return { products, goals, sellers: sellers.map((s) => s.seller_name) };
  },

  async stats(db, { from, to }) {
    const [days, models, types] = await Promise.all([
      db.query<DayStat>(`select day::text as day, ops, units, total::float8 as total from sales_by_day($1, $2)`, [from, to]),
      db.query<ModelStat>(`select short_code, product_name, model, inches, units, total::float8 as total from sales_by_model($1, $2)`, [from, to]),
      db.query<TypeStat>(`select sale_type, ops, units, total::float8 as total from sales_by_type($1, $2)`, [from, to]),
    ]);
    return { days, models, types };
  },

  async sales(db, { from, to, status, product, seller, saleType }) {
    const where = ['sale_date between $1 and $2'];
    const args: unknown[] = [from, to];
    if (status) { args.push(status); where.push(`status = $${args.length}`); }
    if (product) { args.push(product); where.push(`product_id = $${args.length}`); }
    if (seller) { args.push(seller); where.push(`seller_name = $${args.length}`); }
    if (saleType) { args.push(saleType); where.push(`sale_type = $${args.length}`); }
    return db.query<Sale>(`select ${SALE_COLS} from sales where ${where.join(' and ')} order by sold_at desc limit 20000`, args);
  },

  async sale(db, { id: saleId }) {
    return one(await db.query<Sale>(`select ${SALE_COLS} from sales where id = $1`, [saleId]));
  },

  async movements(db, { from, to, product }) {
    const args: unknown[] = [from, to];
    let extra = '';
    if (product) { args.push(product); extra = ` and m.product_id = $3`; }
    return db.query<StockMovement>(
      `select m.id::int as id, m.product_id::text, m.kind, m.qty, m.sale_id::text, m.note, m.created_at,
              p.short_code, p.model, p.name, p.inches, p.technology
       from stock_movements m join products p on p.id = m.product_id
       where ${chileDay('m.created_at')} between $1 and $2${extra}
       order by m.created_at desc limit 20000`, args);
  },

  async audit(db, { from, to }) {
    return db.query<AuditEntry>(
      `select id::int as id, action, entity, entity_id, detail, created_at from audit_log
       where ${chileDay('created_at')} between $1 and $2 order by created_at desc limit 5000`, [from, to]);
  },

  async createProduct(db, { product: p, initialStock, stockNote }) {
    const row = one(await db.query<{ id: string }>(
      `insert into products (${PRODUCT_FIELDS.join(', ')})
       values (${PRODUCT_FIELDS.map((_, i) => `$${i + 1}`).join(',')}) returning id::text`,
      productValues(p)));
    if (initialStock && initialStock > 0) {
      await db.query(`select adjust_stock($1, 'inicial', $2, $3)`, [row.id, initialStock, stockNote ?? 'Stock inicial al crear el producto']);
    }
    return { id: row.id };
  },

  async updateProduct(db, { id: productId, product: p }) {
    one(await db.query(
      `update products set ${PRODUCT_FIELDS.map((f, i) => `${f}=$${i + 2}`).join(', ')}
       where id = $1 and active returning id`,
      [productId, ...productValues(p)]));
    return { ok: true };
  },

  async deleteProduct(db, { id: productId }) {
    one(await db.query(`update products set active = false where id = $1 and active returning id`, [productId]));
    return { ok: true };
  },

  async adjustStock(db, { product, kind, qty, note }) {
    await db.query(`select adjust_stock($1, $2, $3, $4)`, [product, kind, qty, note]);
    return { ok: true };
  },

  async setStocks(db, { items, note }) {
    return one(await db.query<{ r: { changed: number } }>(`select set_stocks($1::jsonb, $2) as r`, [JSON.stringify(items), note])).r;
  },

  async registerSale(db, { product, qty, price, token, seller, allowNegative, saleType }) {
    const r = one(await db.query<{ r: Sale & { duplicate: boolean } }>(
      `select register_sale($1, $2, $3, $4, $5, $6, $7) as r`, [product, qty, price, token, seller, allowNegative, saleType]));
    return r.r;
  },

  async voidSale(db, { id: saleId, reason }) {
    return one(await db.query<{ r: Sale }>(`select void_sale($1, $2) as r`, [saleId, reason])).r;
  },

  async setGoals(db, { daily, monthly }) {
    await db.query(`select set_goal('daily_goal', $1), set_goal('monthly_goal', $2)`, [daily, monthly]);
    return { ok: true };
  },
};
