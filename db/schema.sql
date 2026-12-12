-- =====================================================================
-- SAMSUNG STOCK - Esquema de base de datos para Neon (PostgreSQL)
-- Ejecutar completo una sola vez en: Neon Console > SQL Editor > Run
--
-- Proyecto personal: sin usuarios ni roles. El acceso a la app se
-- protege con un PIN numérico que valida el servidor (api/rpc.ts).
-- Las reglas de stock y ventas siguen viviendo aquí, en funciones
-- atómicas, para que no se dupliquen ventas ni se pierda stock.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- PRODUCTOS (nunca se borran: "eliminar" = active=false, así el historial se conserva)
-- ---------------------------------------------------------------------
create table if not exists products (
  id                  uuid primary key default gen_random_uuid(),
  short_code          text not null check (length(btrim(short_code)) > 0),
  name                text not null default '',
  model               text not null default '',
  upc                 text check (upc is null or upc ~ '^([0-9]{8}|[0-9]{12,14})$'),
  inches              int  check (inches is null or inches > 0),
  technology          text not null default '',
  price               numeric(12,0) not null default 0 check (price >= 0),
  low_stock_threshold int  not null default 2 check (low_stock_threshold >= 0),
  category            text not null default 'tv',  -- 'tv' o 'audio'
  cmr_price           numeric(12,0),               -- precio con tarjeta CMR (oferta)
  normal_price        numeric(12,0),               -- precio normal (el tachado)
  offer_until         date,                        -- vigencia de la oferta
  falabella_url       text,                        -- enlace directo al producto en falabella.com
  seller              text not null default '',    -- quién lo vende en Falabella (Falabella / Samsung)
  prices_checked_at   date,                        -- cuándo se revisaron los precios
  needs_review        boolean not null default false,
  review_note         text not null default '',
  active              boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
-- Columnas agregadas después de la primera versión (no hacen nada si ya existen)
-- y sus reglas. Así el mismo archivo sirve para bases nuevas y antiguas.
alter table products add column if not exists category text not null default 'tv';
alter table products add column if not exists cmr_price numeric(12,0);
alter table products add column if not exists normal_price numeric(12,0);
alter table products add column if not exists offer_until date;
alter table products add column if not exists falabella_url text;
alter table products add column if not exists seller text not null default '';
alter table products add column if not exists prices_checked_at date;
do $$ begin
  alter table products add constraint products_category_ck check (category in ('tv','audio'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table products add constraint products_cmr_price_ck check (cmr_price is null or cmr_price > 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table products add constraint products_normal_price_ck check (normal_price is null or normal_price > 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table products add constraint products_falabella_url_ck check (falabella_url is null or falabella_url ~ '^https://www\.falabella\.com/');
exception when duplicate_object then null; end $$;

create unique index if not exists products_short_code_uq on products (lower(btrim(short_code))) where active;
create unique index if not exists products_upc_uq on products (upc) where active and upc is not null;
create index if not exists products_inches_idx on products (inches, model);

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists products_touch on products;
create trigger products_touch before update on products
  for each row execute function touch_updated_at();

-- ---------------------------------------------------------------------
-- MOVIMIENTOS DE STOCK (libro mayor). Stock = suma de movimientos.
-- Stock disponible = inicial + entradas - salidas manuales - ventas (+ anulaciones)
-- ---------------------------------------------------------------------
create table if not exists stock_movements (
  id          bigint generated always as identity primary key,
  product_id  uuid not null references products(id),
  kind        text not null check (kind in ('inicial','entrada','salida','venta','anulacion_venta')),
  qty         int  not null check (qty <> 0),            -- con signo
  sale_id     uuid,
  note        text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists stock_movements_product_idx on stock_movements (product_id);
create index if not exists stock_movements_created_idx on stock_movements (created_at desc);

-- La vista se recrea para incluir las columnas nuevas de products.
drop view if exists products_stock;
create view products_stock as
  select p.*, coalesce((select sum(m.qty) from stock_movements m where m.product_id = p.id), 0)::int as stock
  from products p;

-- ---------------------------------------------------------------------
-- VENTAS (precio y datos del producto quedan "congelados" en cada venta)
-- ---------------------------------------------------------------------
create table if not exists sales (
  id             uuid primary key default gen_random_uuid(),
  client_token   uuid not null unique,                    -- evita ventas duplicadas
  product_id     uuid not null references products(id),
  short_code     text not null,
  product_name   text not null,
  model          text not null default '',
  inches         int,
  technology     text not null default '',
  qty            int  not null check (qty > 0),
  unit_price     numeric(12,0) not null check (unit_price > 0),
  total          numeric(14,0) generated always as (qty * unit_price) stored,
  seller_name    text not null default '',                -- texto libre, opcional
  sold_at        timestamptz not null default now(),
  sale_date      date not null,                           -- día calendario en America/Santiago
  status         text not null default 'activa' check (status in ('activa','anulada')),
  stock_override boolean not null default false,          -- se vendió sin stock suficiente
  voided_at      timestamptz,
  void_reason    text
);
create index if not exists sales_date_idx on sales (sale_date) where status = 'activa';

-- ---------------------------------------------------------------------
-- METAS y AUDITORÍA
-- ---------------------------------------------------------------------
create table if not exists settings (
  key         text primary key check (key in ('daily_goal','monthly_goal')),
  value       numeric(14,0) not null default 0 check (value >= 0),
  updated_at  timestamptz not null default now()
);
insert into settings (key, value) values ('daily_goal', 0), ('monthly_goal', 0) on conflict (key) do nothing;

create table if not exists audit_log (
  id         bigint generated always as identity primary key,
  action     text not null,
  entity     text not null,
  entity_id  text,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function audit(p_action text, p_entity text, p_id text, p_detail jsonb)
returns void language sql as $$
  insert into audit_log (action, entity, entity_id, detail)
  values (p_action, p_entity, p_id, coalesce(p_detail, '{}'::jsonb));
$$;

create or replace function audit_products() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    perform audit('producto_creado','products',new.id::text,to_jsonb(new));
  elsif old.active and not new.active then
    perform audit('producto_eliminado','products',new.id::text,to_jsonb(old));
  else
    perform audit('producto_editado','products',new.id::text,jsonb_build_object('antes',to_jsonb(old),'despues',to_jsonb(new)));
  end if;
  return new;
end $$;
drop trigger if exists products_audit on products;
create trigger products_audit after insert or update on products
  for each row execute function audit_products();

-- ---------------------------------------------------------------------
-- FUNCIONES DE NEGOCIO (atómicas, con bloqueo de fila por producto)
-- ---------------------------------------------------------------------
create or replace function product_stock(p_product uuid) returns int
language sql stable as $$
  select coalesce(sum(qty), 0)::int from stock_movements where product_id = p_product;
$$;

-- Registrar venta. Idempotente por p_token (reintentos no duplican).
drop function if exists register_sale(uuid, int, numeric, uuid, text, boolean);
create function register_sale(
  p_product uuid, p_qty int, p_price numeric, p_token uuid,
  p_seller text default '', p_allow_negative boolean default false
) returns jsonb
language plpgsql as $$
declare
  prod  products%rowtype;
  s     sales%rowtype;
  cur   int;
begin
  if p_qty is null or p_qty < 1 or p_qty > 1000 then raise exception 'DATO_INVALIDO: cantidad debe estar entre 1 y 1000'; end if;
  if p_price is null or p_price <= 0 or p_price <> trunc(p_price) then raise exception 'DATO_INVALIDO: el precio debe ser un monto entero en CLP mayor a 0'; end if;
  if p_token is null then raise exception 'DATO_INVALIDO: falta token de operación'; end if;

  -- Bloquea el producto: las ventas simultáneas sobre el mismo stock se serializan.
  select * into prod from products where id = p_product and active for update;
  if not found then raise exception 'PRODUCTO_NO_ENCONTRADO: el producto no existe o fue dado de baja'; end if;

  -- Reintento de la misma operación: devolver la venta ya registrada.
  select * into s from sales where client_token = p_token;
  if found then
    return to_jsonb(s) || jsonb_build_object('duplicate', true);
  end if;

  cur := product_stock(prod.id);
  if cur < p_qty and not coalesce(p_allow_negative, false) then
    raise exception 'STOCK_INSUFICIENTE: stock disponible %, solicitado %', cur, p_qty;
  end if;

  insert into sales (client_token, product_id, short_code, product_name, model, inches, technology,
                     qty, unit_price, seller_name, sale_date, stock_override)
  values (p_token, prod.id, prod.short_code, prod.name, prod.model, prod.inches, prod.technology,
          p_qty, p_price, coalesce(btrim(p_seller), ''),
          (now() at time zone 'America/Santiago')::date,
          cur < p_qty)
  returning * into s;

  insert into stock_movements (product_id, kind, qty, sale_id, note)
  values (prod.id, 'venta', -p_qty, s.id,
          case when cur < p_qty then 'Venta sin stock suficiente (autorizada)' else '' end);

  perform audit('venta_registrada','sales',s.id::text,
    jsonb_build_object('producto',prod.short_code,'cantidad',p_qty,'precio',p_price,'vendedor',s.seller_name,'excepcion_stock',cur < p_qty));
  return to_jsonb(s) || jsonb_build_object('duplicate', false);
end $$;

-- Anular venta. Devuelve el stock y conserva la trazabilidad.
create or replace function void_sale(p_sale uuid, p_reason text) returns jsonb
language plpgsql as $$
declare s sales%rowtype;
begin
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'DATO_INVALIDO: indica el motivo de la anulación'; end if;
  select * into s from sales where id = p_sale for update;
  if not found then raise exception 'VENTA_NO_ENCONTRADA: la venta no existe'; end if;
  if s.status = 'anulada' then raise exception 'YA_ANULADA: la venta ya estaba anulada'; end if;
  perform 1 from products where id = s.product_id for update;
  update sales set status='anulada', voided_at=now(), void_reason=btrim(p_reason) where id = s.id
    returning * into s;
  insert into stock_movements (product_id, kind, qty, sale_id, note)
  values (s.product_id, 'anulacion_venta', s.qty, s.id, 'Anulación: ' || btrim(p_reason));
  perform audit('venta_anulada','sales',s.id::text, jsonb_build_object('motivo',p_reason,'total',s.total));
  return to_jsonb(s);
end $$;

-- Ajustes manuales de stock: inicial (una sola vez), entrada, salida.
create or replace function adjust_stock(p_product uuid, p_kind text, p_qty int, p_note text default '')
returns jsonb language plpgsql as $$
declare cur int; m stock_movements%rowtype;
begin
  if p_kind not in ('inicial','entrada','salida') then raise exception 'DATO_INVALIDO: tipo de movimiento no válido'; end if;
  if p_qty is null or p_qty < 1 or p_qty > 100000 then raise exception 'DATO_INVALIDO: cantidad no válida'; end if;
  perform 1 from products where id = p_product and active for update;
  if not found then raise exception 'PRODUCTO_NO_ENCONTRADO: el producto no existe o fue dado de baja'; end if;
  cur := product_stock(p_product);
  if p_kind = 'inicial' and exists (select 1 from stock_movements where product_id = p_product and kind = 'inicial') then
    raise exception 'STOCK_INICIAL_EXISTE: este producto ya tiene stock inicial; usa "Entrada" para agregar unidades';
  end if;
  if p_kind = 'salida' and cur < p_qty then
    raise exception 'STOCK_INSUFICIENTE: stock disponible %, salida solicitada %', cur, p_qty;
  end if;
  insert into stock_movements (product_id, kind, qty, note)
  values (p_product, p_kind, case when p_kind = 'salida' then -p_qty else p_qty end, coalesce(btrim(p_note),''))
  returning * into m;
  perform audit('stock_'||p_kind,'products',p_product::text, jsonb_build_object('cantidad',p_qty,'nota',p_note,'stock_antes',cur));
  return to_jsonb(m);
end $$;

create or replace function set_goal(p_key text, p_value numeric) returns void
language plpgsql as $$
begin
  if p_key not in ('daily_goal','monthly_goal') then raise exception 'DATO_INVALIDO: meta desconocida'; end if;
  if p_value is null or p_value < 0 or p_value <> trunc(p_value) then raise exception 'DATO_INVALIDO: la meta debe ser un monto entero en CLP'; end if;
  update settings set value = p_value, updated_at = now() where key = p_key;
  perform audit('meta_modificada','settings',p_key,jsonb_build_object('valor',p_value));
end $$;

-- Indicadores agregados
create or replace function sales_by_day(p_from date, p_to date)
returns table (day date, ops int, units int, total numeric)
language sql stable as $$
  select sale_date, count(*)::int, coalesce(sum(qty),0)::int, coalesce(sum(total),0)
  from sales
  where status = 'activa' and sale_date between p_from and p_to
  group by sale_date order by sale_date;
$$;

create or replace function sales_by_model(p_from date, p_to date)
returns table (short_code text, product_name text, model text, inches int, units int, total numeric)
language sql stable as $$
  select short_code, max(product_name), max(model), max(inches), sum(qty)::int, sum(total)
  from sales
  where status = 'activa' and sale_date between p_from and p_to
  group by short_code order by sum(total) desc;
$$;
