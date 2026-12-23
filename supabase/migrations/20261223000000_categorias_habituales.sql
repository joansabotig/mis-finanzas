-- Migración 6: categorías habituales y extraordinarias
-- Las habituales (súper, nafta, fijos, sueldo) se usan para el promedio mensual de
-- Reportes → Promedio; las extraordinarias quedan afuera de esa cuenta.
-- Es aditiva: no borra ni cambia movimientos.

begin;

-- ---------- 1. Columna nueva ----------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'categories' and column_name = 'is_habitual'
  ) then
    alter table public.categories add column is_habitual boolean not null default true;

    -- Punto de partida (se cambia desde la app). Solo la primera vez, para no pisar
    -- lo que se haya elegido si la migración se corre de nuevo.
    update public.categories set is_habitual = false
    where kind = 'expense' and (name in ('Casa', 'Otros', 'Viajes') or grp = 'inversion');
  end if;
end $$;

-- ---------- 2. Usuarios nuevos: mismas categorías, ya clasificadas ----------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_settings (user_id) values (new.id)
  on conflict (user_id) do nothing;

  insert into public.accounts (user_id, name, type, currency, sort_order)
  values (new.id, 'Efectivo', 'cash', 'ARS', 1);

  insert into public.categories (user_id, name, kind, grp, icon, is_habitual) values
    (new.id, 'Sueldo',           'income',  null,        'payments', true),
    (new.id, 'Ingresos extra',   'income',  null,        'add_card', true),
    (new.id, 'Rendimientos',     'income',  'inversion', 'trending_up', true),
    (new.id, 'Servicios',        'expense', 'fijo',      'bolt', true),
    (new.id, 'Suscripciones',    'expense', 'fijo',      'subscriptions', true),
    (new.id, 'Seguros',          'expense', 'fijo',      'shield', true),
    (new.id, 'Impuestos',        'expense', 'fijo',      'account_balance', true),
    (new.id, 'Alquiler / Casa',  'expense', 'casa',      'home', true),
    (new.id, 'Supermercado',     'expense', 'variable',  'shopping_cart', true),
    (new.id, 'Transporte',       'expense', 'variable',  'local_gas_station', true),
    (new.id, 'Comida y salidas', 'expense', 'variable',  'restaurant', true),
    (new.id, 'Salud',            'expense', 'variable',  'local_hospital', true),
    (new.id, 'Compras',          'expense', 'variable',  'shopping_bag', true),
    (new.id, 'Otros',            'expense', 'variable',  'more_horiz', false),
    (new.id, 'Inversión',        'expense', 'inversion', 'savings', false)
  on conflict do nothing;

  return new;
end;
$$;

-- ---------- 3. Restaurar un backup: conserva la marca ----------
-- Los backups anteriores no la traen: esas categorías quedan como habituales.
create or replace function public.restore_my_data(payload jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  d  jsonb := payload->'data';
begin
  if me is null then raise exception 'No hay sesión' using errcode = '42501'; end if;
  if payload->>'app' is distinct from 'mis-finanzas' or d is null then
    raise exception 'El archivo no es un backup de Mis Finanzas';
  end if;

  delete from public.transactions    where user_id = me;
  delete from public.recurring_items where user_id = me;
  delete from public.savings_goals   where user_id = me;
  delete from public.exchange_rates  where user_id = me;
  delete from public.accounts        where user_id = me;
  delete from public.categories      where user_id = me;

  insert into public.categories (id, user_id, name, kind, grp, icon, color, is_active, is_habitual)
  select r.id, me, r.name, r.kind, r.grp, r.icon, r.color, coalesce(r.is_active, true), coalesce(r.is_habitual, true)
  from jsonb_populate_recordset(null::public.categories, coalesce(d->'categories', '[]')) r;

  insert into public.accounts (id, user_id, name, type, currency, initial_balance, monthly_rate,
                               include_in_total, is_active, sort_order, closing_day, due_day, credit_limit)
  select r.id, me, r.name, r.type, r.currency, coalesce(r.initial_balance, 0), r.monthly_rate,
         coalesce(r.include_in_total, true), coalesce(r.is_active, true), coalesce(r.sort_order, 0),
         r.closing_day, r.due_day, r.credit_limit
  from jsonb_populate_recordset(null::public.accounts, coalesce(d->'accounts', '[]')) r;

  insert into public.recurring_items (id, user_id, name, kind, estimated_amount, currency, category_id,
                                      default_account_id, due_day, is_active, sort_order)
  select r.id, me, r.name, coalesce(r.kind, 'expense'), r.estimated_amount, coalesce(r.currency, 'ARS'),
         r.category_id, r.default_account_id, r.due_day, coalesce(r.is_active, true), coalesce(r.sort_order, 0)
  from jsonb_populate_recordset(null::public.recurring_items, coalesce(d->'recurring_items', '[]')) r;

  insert into public.transactions (id, user_id, date, type, account_id, amount, to_account_id, to_amount,
                                   category_id, description, recurring_id, period, created_at,
                                   installment_group, installment_number, installment_total)
  select r.id, me, r.date, r.type, r.account_id, r.amount, r.to_account_id, r.to_amount,
         r.category_id, r.description, r.recurring_id, r.period, coalesce(r.created_at, now()),
         r.installment_group, r.installment_number, r.installment_total
  from jsonb_populate_recordset(null::public.transactions, coalesce(d->'transactions', '[]')) r;

  insert into public.exchange_rates (id, user_id, date, source, rate)
  select r.id, me, r.date, coalesce(r.source, 'manual'), r.rate
  from jsonb_populate_recordset(null::public.exchange_rates, coalesce(d->'exchange_rates', '[]')) r;

  insert into public.savings_goals (id, user_id, name, monthly_allocation, target_amount, currency, is_active)
  select r.id, me, r.name, r.monthly_allocation, r.target_amount, coalesce(r.currency, 'ARS'), coalesce(r.is_active, true)
  from jsonb_populate_recordset(null::public.savings_goals, coalesce(d->'savings_goals', '[]')) r;

  if d->'user_settings'->>'rate_source' is not null then
    insert into public.user_settings (user_id, rate_source)
    values (me, d->'user_settings'->>'rate_source')
    on conflict (user_id) do update set rate_source = excluded.rate_source, updated_at = now();
  end if;

  return jsonb_build_object(
    'accounts',     (select count(*) from public.accounts where user_id = me),
    'categories',   (select count(*) from public.categories where user_id = me),
    'recurring',    (select count(*) from public.recurring_items where user_id = me),
    'transactions', (select count(*) from public.transactions where user_id = me)
  );
end;
$$;

commit;

-- Que la API vea la columna nueva enseguida.
notify pgrst, 'reload schema';
