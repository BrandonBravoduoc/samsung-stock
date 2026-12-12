-- 003 · Tipo de venta: Boleta, F12 o Kiosco.
--   Boleta: venta directa por caja      -> DESCUENTA stock de la tienda.
--   F12:    despacho desde la tienda    -> no descuenta stock.
--   Kiosco: venta por internet/página   -> no descuenta stock.
-- Las tres suman a las ventas y a las metas. Las ventas anteriores quedan como Boleta
-- (todas descontaron stock al registrarse).

alter table sales add column if not exists sale_type text not null default 'boleta';
do $$ begin
  alter table sales add constraint sales_sale_type_ck check (sale_type in ('boleta','f12','kiosco'));
exception when duplicate_object then null; end $$;
create index if not exists sales_type_idx on sales (sale_type, sale_date) where status = 'activa';

-- Registrar venta con tipo. Idempotente por p_token (reintentos no duplican).
create or replace function register_sale(
  p_product uuid, p_qty int, p_price numeric, p_token uuid,
  p_seller text, p_allow_negative boolean, p_type text
) returns jsonb
language plpgsql as $$
declare
  prod   products%rowtype;
  s      sales%rowtype;
  cur    int;
  moves  boolean := p_type = 'boleta';   -- solo la boleta mueve stock
  short  boolean;
begin
  if p_type is null or p_type not in ('boleta','f12','kiosco') then raise exception 'DATO_INVALIDO: el tipo de venta debe ser Boleta, F12 o Kiosco'; end if;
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
  short := moves and cur < p_qty;
  if short and not coalesce(p_allow_negative, false) then
    raise exception 'STOCK_INSUFICIENTE: stock disponible %, solicitado %', cur, p_qty;
  end if;

  insert into sales (client_token, product_id, short_code, product_name, model, inches, technology,
                     qty, unit_price, seller_name, sale_date, stock_override, sale_type)
  values (p_token, prod.id, prod.short_code, prod.name, prod.model, prod.inches, prod.technology,
          p_qty, p_price, coalesce(btrim(p_seller), ''),
          (now() at time zone 'America/Santiago')::date,
          short, p_type)
  returning * into s;

  if moves then
    insert into stock_movements (product_id, kind, qty, sale_id, note)
    values (prod.id, 'venta', -p_qty, s.id,
            case when short then 'Venta sin stock suficiente (autorizada)' else '' end);
  end if;

  perform audit('venta_registrada','sales',s.id::text,
    jsonb_build_object('producto',prod.short_code,'cantidad',p_qty,'precio',p_price,'tipo',p_type,
                       'vendedor',s.seller_name,'excepcion_stock',short));
  return to_jsonb(s) || jsonb_build_object('duplicate', false);
end $$;

-- La versión anterior (sin tipo) sigue funcionando mientras se publica la app nueva: registra Boleta.
create or replace function register_sale(
  p_product uuid, p_qty int, p_price numeric, p_token uuid,
  p_seller text default '', p_allow_negative boolean default false
) returns jsonb
language sql as $$
  select register_sale(p_product, p_qty, p_price, p_token, p_seller, p_allow_negative, 'boleta');
$$;

-- Anular venta: solo devuelve stock si la venta lo había descontado (Boleta).
create or replace function void_sale(p_sale uuid, p_reason text) returns jsonb
language plpgsql as $$
declare s sales%rowtype; moved boolean;
begin
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'DATO_INVALIDO: indica el motivo de la anulación'; end if;
  select * into s from sales where id = p_sale for update;
  if not found then raise exception 'VENTA_NO_ENCONTRADA: la venta no existe'; end if;
  if s.status = 'anulada' then raise exception 'YA_ANULADA: la venta ya estaba anulada'; end if;
  perform 1 from products where id = s.product_id for update;
  moved := exists (select 1 from stock_movements where sale_id = s.id and kind = 'venta');
  update sales set status='anulada', voided_at=now(), void_reason=btrim(p_reason) where id = s.id
    returning * into s;
  if moved then
    insert into stock_movements (product_id, kind, qty, sale_id, note)
    values (s.product_id, 'anulacion_venta', s.qty, s.id, 'Anulación: ' || btrim(p_reason));
  end if;
  perform audit('venta_anulada','sales',s.id::text,
    jsonb_build_object('motivo',p_reason,'total',s.total,'tipo',s.sale_type,'stock_devuelto',moved));
  return to_jsonb(s);
end $$;

-- Ventas por tipo (para el resumen del día y del mes).
create or replace function sales_by_type(p_from date, p_to date)
returns table (sale_type text, ops int, units int, total numeric)
language sql stable as $$
  select sale_type, count(*)::int, coalesce(sum(qty),0)::int, coalesce(sum(total),0)
  from sales
  where status = 'activa' and sale_date between p_from and p_to
  group by sale_type;
$$;
