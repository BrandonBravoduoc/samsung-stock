/* Tipos compartidos entre el navegador (src/client) y el servidor (server/, api/). */

export type MovementKind = 'inicial' | 'entrada' | 'salida' | 'venta' | 'anulacion_venta';
export type ManualMovementKind = 'inicial' | 'entrada' | 'salida';
export type SaleStatus = 'activa' | 'anulada';
export type Category = 'tv' | 'audio';
/** Boleta: venta por caja (descuenta stock). F12: despacho desde tienda. Kiosco: venta por internet. */
export type SaleType = 'boleta' | 'f12' | 'kiosco';
export const SALE_TYPES: readonly SaleType[] = ['boleta', 'f12', 'kiosco'];
export const SALE_TYPE_LABEL: Record<SaleType, string> = { boleta: 'Boleta', f12: 'F12', kiosco: 'Kiosco' };

/** Datos editables de un producto (lo que se envía al crear o editar). */
export interface ProductInput {
  short_code: string;
  name: string;
  model: string;
  upc: string | null;
  inches: number | null;
  technology: string;
  price: number;
  low_stock_threshold: number;
  needs_review: boolean;
  review_note: string;
  category: Category;
  /** Precio con tarjeta CMR (oferta). */
  cmr_price: number | null;
  /** Precio normal, el que Falabella muestra tachado. */
  normal_price: number | null;
  /** Fecha AAAA-MM-DD hasta la que rige la oferta. */
  offer_until: string | null;
  /** Enlace directo al producto en falabella.com. */
  falabella_url: string | null;
  /** Quién lo vende en Falabella (Falabella / Samsung). */
  seller: string;
  /** Fecha AAAA-MM-DD en que se revisaron los precios. */
  prices_checked_at: string | null;
}

/** Producto tal como lo devuelve la vista products_stock. */
export interface Product extends ProductInput {
  id: string;
  active: boolean;
  stock: number;
  created_at: string;
  updated_at: string;
}

export interface Sale {
  id: string;
  client_token: string;
  product_id: string;
  short_code: string;
  product_name: string;
  model: string;
  inches: number | null;
  technology: string;
  qty: number;
  unit_price: number;
  total: number;
  seller_name: string;
  sold_at: string;
  sale_date: string;
  status: SaleStatus;
  stock_override: boolean;
  sale_type: SaleType;
  voided_at: string | null;
  void_reason: string | null;
}

export interface StockMovement {
  id: number;
  product_id: string;
  kind: MovementKind;
  qty: number;
  sale_id: string | null;
  note: string;
  created_at: string;
  short_code: string;
  model: string;
  name: string;
  inches: number | null;
  technology: string;
}

export interface AuditEntry {
  id: number;
  action: string;
  entity: string;
  entity_id: string | null;
  detail: unknown;
  created_at: string;
}

export interface DayStat { day: string; ops: number; units: number; total: number }
export interface ModelStat { short_code: string; product_name: string; model: string; inches: number | null; units: number; total: number }
export interface TypeStat { sale_type: SaleType; ops: number; units: number; total: number }
export interface Goals { daily: number; monthly: number }

/** Producto leído desde el CSV del catálogo, antes de guardarlo. */
export interface CatalogItem extends ProductInput { initial_stock: number }

/**
 * Contrato de la API: cada acción tiene sus parámetros y su respuesta.
 * El cliente llama a POST /api/rpc con { action, params }.
 */
export interface Api {
  login: { params: { pin: string }; result: { ok: true } };
  logout: { params: Record<string, never>; result: { ok: true } };
  session: { params: Record<string, never>; result: { authenticated: boolean } };

  core: { params: Record<string, never>; result: { products: Product[]; goals: Goals; sellers: string[] } };
  stats: { params: { from: string; to: string }; result: { days: DayStat[]; models: ModelStat[]; types: TypeStat[] } };

  sales: { params: { from: string; to: string; status?: SaleStatus | ''; product?: string; seller?: string; saleType?: SaleType | '' }; result: Sale[] };
  sale: { params: { id: string }; result: Sale };
  movements: { params: { from: string; to: string; product?: string }; result: StockMovement[] };
  audit: { params: { from: string; to: string }; result: AuditEntry[] };

  createProduct: { params: { product: ProductInput; initialStock?: number; stockNote?: string }; result: { id: string } };
  updateProduct: { params: { id: string; product: ProductInput }; result: { ok: true } };
  deleteProduct: { params: { id: string }; result: { ok: true } };
  adjustStock: { params: { product: string; kind: ManualMovementKind; qty: number; note: string }; result: { ok: true } };
  /** Guarda varios cambios de stock (pantalla Stock). expected = stock que se veía al editar. */
  setStocks: { params: { items: { product: string; expected: number; target: number }[]; note: string }; result: { changed: number } };

  registerSale: {
    params: { product: string; qty: number; price: number; token: string; seller: string; allowNegative: boolean; saleType: SaleType };
    result: Sale & { duplicate: boolean };
  };
  voidSale: { params: { id: string; reason: string }; result: Sale };
  setGoals: { params: { daily: number; monthly: number }; result: { ok: true } };
}

export type Action = keyof Api;
export type Params<A extends Action> = Api[A]['params'];
export type Result<A extends Action> = Api[A]['result'];

/** Error con código de negocio (STOCK_INSUFICIENTE, PIN_INCORRECTO, ...). */
export interface ApiErrorBody { error: { code: string; message: string } }
