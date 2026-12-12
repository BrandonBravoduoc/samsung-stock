-- 004 · Guardar varios cambios de stock de una vez (pantalla Stock con botones − / +).
-- Recibe una lista [{product, expected, target}]:
--   expected = stock que el teléfono veía al empezar a editar
--   target   = stock nuevo que eligió el vendedor
-- Si otro teléfono cambió ese modelo mientras tanto (stock actual <> expected), no guarda
-- nada y avisa, para no pisar el cambio del otro. Todo o nada: una sola transacción.
-- Registra la diferencia como movimiento: stock inicial (si el modelo no tenía), entrada o salida.
create or replace function set_stocks(p_items jsonb, p_note text default '') returns jsonb
language plpgsql as $$
declare
  it       jsonb;
  pid      uuid;
  expected int;
  target   int;
  cur      int;
  diff     int;
  v_kind   text;
  changed  int := 0;
  code     text;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'DATO_INVALIDO: no hay cambios de stock para guardar';
  end if;
  if jsonb_array_length(p_items) > 500 then raise exception 'DATO_INVALIDO: demasiados cambios a la vez'; end if;

  -- Orden fijo por producto: dos teléfonos guardando a la vez no se bloquean entre sí.
  for it in select value from jsonb_array_elements(p_items) order by value->>'product' loop
    pid      := (it->>'product')::uuid;
    expected := (it->>'expected')::int;
    target   := (it->>'target')::int;
    if target is null or target < 0 or target > 100000 then raise exception 'DATO_INVALIDO: stock no válido'; end if;

    select short_code into code from products where id = pid and active for update;
    if not found then raise exception 'PRODUCTO_NO_ENCONTRADO: un modelo ya no está en el catálogo'; end if;
    cur := product_stock(pid);
    if expected is not null and cur <> expected then
      raise exception 'CAMBIO_CONCURRENTE: el stock de % cambió en otro dispositivo (ahora %). Revisa y vuelve a guardar.', code, cur;
    end if;

    diff := target - cur;
    continue when diff = 0;
    if diff > 0 then
      v_kind := case when exists (select 1 from stock_movements where product_id = pid and kind = 'inicial') then 'entrada' else 'inicial' end;
    else
      v_kind := 'salida';
    end if;
    insert into stock_movements (product_id, kind, qty, note)
    values (pid, v_kind, diff, coalesce(nullif(btrim(p_note), ''), 'Ajuste desde la pantalla Stock'));
    perform audit('stock_' || v_kind, 'products', pid::text,
      jsonb_build_object('cantidad', abs(diff), 'stock_antes', cur, 'stock_nuevo', target, 'nota', p_note));
    changed := changed + 1;
  end loop;
  return jsonb_build_object('changed', changed);
end $$;
