-- Migración 7: gastos puntuales y avisos de vencimientos
--  1. transactions.is_one_off: un movimiento de una sola vez (un cumpleaños, un
--     celular) queda fuera del promedio habitual sin cambiarle la categoría.
--  2. Avisos en el celular: suscripciones de cada dispositivo y funciones que
--     arman los avisos y los mandan a la Edge Function "avisos" una vez por día.
-- Es aditiva: no borra ni cambia movimientos. Se puede correr más de una vez.
-- Los avisos necesitan además los pasos de SETUP.md §11.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

begin;

-- ---------- 1. Gastos puntuales ----------
alter table public.transactions add column if not exists is_one_off boolean not null default false;

-- Restaurar un backup conserva la marca (los anteriores no la traen).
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
                                   installment_group, installment_number, installment_total, is_one_off)
  select r.id, me, r.date, r.type, r.account_id, r.amount, r.to_account_id, r.to_amount,
         r.category_id, r.description, r.recurring_id, r.period, coalesce(r.created_at, now()),
         r.installment_group, r.installment_number, r.installment_total, coalesce(r.is_one_off, false)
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

-- ---------- 2. Preferencia: con cuántos días de anticipación avisar ----------
alter table public.user_settings add column if not exists notify_days int not null default 3
  check (notify_days between 0 and 15);

-- ---------- 3. Dispositivos que reciben avisos ----------
create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
drop policy if exists "own rows" on public.push_subscriptions;
create policy "own rows" on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "mfa" on public.push_subscriptions;
create policy "mfa" on public.push_subscriptions as restrictive for all to authenticated
  using ((select public.mfa_level_ok()));
revoke all on public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;

-- El alta va por función: si en el mismo celular entra otra persona, el
-- dispositivo pasa a ser suyo y la anterior deja de recibir avisos ahí.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or not public.mfa_level_ok() then
    raise exception 'No hay sesión' using errcode = '42501';
  end if;
  -- Solo servicios de notificaciones conocidos (Chrome/Android, Firefox, Safari, Edge).
  if p_endpoint !~ '^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
     or length(p_endpoint) > 1000 or length(p_p256dh) > 200 or length(p_auth) > 100 then
    raise exception 'Suscripción no válida';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (me, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  -- Tope por usuario: quedan los 10 más nuevos.
  delete from public.push_subscriptions
  where id in (select id from public.push_subscriptions where user_id = me order by created_at desc offset 10);
end;
$$;
revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- ---------- 4. Armado de los avisos (esquema privado: no lo ve la API) ----------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- Pedidos enviados: para limitar las pruebas y dar de baja dispositivos que ya no existen.
create table if not exists private.push_log (
  request_id bigint not null,
  user_id    uuid references auth.users on delete cascade,
  kind       text not null,
  sent_at    timestamptz not null default now()
);

-- Día pedido dentro del mes de p_date, recortado al último (31 → 30/28).
create or replace function private.day_in_month(p_date date, p_day int)
returns date
language sql
immutable
set search_path = ''
as $$
  select least(
    date_trunc('month', p_date)::date + (p_day - 1),
    (date_trunc('month', p_date) + interval '1 month')::date - 1
  );
$$;

create or replace function private.format_money(p_amount numeric, p_currency text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_currency = 'USD' then 'US$ ' else '$ ' end
      || replace(to_char(round(p_amount), 'FM999,999,999,999,990'), ',', '.');
$$;

-- Lo que vence en p_today o dentro de notify_days y todavía no está pagado.
-- Las tarjetas usan el mismo ciclo que la app (web/src/app/core/util/cards.ts).
create or replace function private.due_items(p_today date)
returns table (user_id uuid, due date, name text, amount numeric, currency text, is_card boolean)
language sql
stable
set search_path = ''
as $$
  with dates as (
    select s.user_id, p_today + n.days as due
    from public.user_settings s
    cross join lateral (select distinct unnest(array[0, s.notify_days]) as days) n
  ),
  cards as (
    select a.id, a.user_id, a.name, a.currency, a.closing_day, a.due_day,
           case when private.day_in_month(p_today, a.closing_day) <= p_today
                then private.day_in_month(p_today, a.closing_day)
                else private.day_in_month((date_trunc('month', p_today) - interval '1 month')::date, a.closing_day)
           end as last_closing
    from public.accounts a
    where a.type = 'credit_card' and a.is_active and a.closing_day is not null and a.due_day is not null
  ),
  cycles as (
    select c.*,
           private.day_in_month((date_trunc('month', c.last_closing) - interval '1 month')::date, c.closing_day) as previous_closing,
           case when private.day_in_month(c.last_closing, c.due_day) > c.last_closing
                then private.day_in_month(c.last_closing, c.due_day)
                else private.day_in_month((date_trunc('month', c.last_closing) + interval '1 month')::date, c.due_day)
           end as due
    from cards c
  ),
  debts as (
    select c.user_id, c.due, c.name, c.currency,
           coalesce((select sum(case t.type when 'expense' then t.amount when 'income' then -t.amount else 0 end)
                     from public.transactions t
                     where t.account_id = c.id and t.date > c.previous_closing and t.date <= c.last_closing), 0)
         - coalesce((select sum(coalesce(t.to_amount, t.amount))
                     from public.transactions t
                     where t.type = 'transfer' and t.to_account_id = c.id and t.date > c.last_closing), 0) as pending
    from cycles c
  )
  select d.user_id, d.due, r.name, r.estimated_amount, r.currency, false
  from dates d
  join public.recurring_items r on r.user_id = d.user_id
  where r.is_active and r.kind = 'expense' and r.due_day is not null
    and private.day_in_month(d.due, r.due_day) = d.due
    and not exists (
      select 1 from public.transactions t
      where t.recurring_id = r.id and t.period = to_char(d.due, 'YYYY-MM'))
  union all
  select d.user_id, d.due, b.name, b.pending, b.currency, true
  from dates d
  join debts b on b.user_id = d.user_id and b.due = d.due
  where b.pending > 0;
$$;

-- Un aviso por usuario y por fecha de vencimiento.
create or replace function private.due_notices(p_today date)
returns table (user_id uuid, title text, body text, url text, tag text)
language sql
stable
set search_path = ''
as $$
  select i.user_id,
         w.label || case when count(*) = 1 then ' vence ' || min(i.name) else ' vencen ' || count(*) || ' pagos' end,
         case when count(*) = 1
              then coalesce(private.format_money(min(i.amount), min(i.currency)), 'Sin monto estimado')
              else string_agg(i.name || coalesce(' ' || private.format_money(i.amount, i.currency), ''), ' · '
                              order by i.amount desc nulls last, i.name)
         end,
         case when bool_and(i.is_card) then '/' else '/fijos?mes=' || to_char(i.due, 'YYYY-MM') end,
         'vence-' || i.due
  from private.due_items(p_today) i
  cross join lateral (
    select case i.due - p_today when 0 then 'Hoy' when 1 then 'Mañana' else 'En ' || (i.due - p_today) || ' días' end as label
  ) w
  group by i.user_id, i.due, w.label;
$$;

-- ---------- 5. Envío ----------
-- La URL y la clave de la Edge Function se guardan en Vault (SETUP.md §11).
create or replace function private.send_notice(p_user uuid, p_kind text, p_title text, p_body text, p_url text, p_tag text)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_url    text := (select decrypted_secret from vault.decrypted_secrets where name = 'avisos_url');
  v_secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'avisos_secret');
  v_subs   jsonb;
begin
  if v_url is null or v_secret is null then
    raise exception 'Falta configurar los avisos en el servidor';
  end if;
  select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
    into v_subs from public.push_subscriptions s where s.user_id = p_user;
  if v_subs is null then return false; end if;

  insert into private.push_log (request_id, user_id, kind)
  values (
    net.http_post(
      url     := v_url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-avisos-secret', v_secret),
      body    := jsonb_build_object(
        'subscriptions', v_subs,
        'notice', jsonb_build_object('title', p_title, 'body', p_body, 'url', p_url, 'tag', p_tag)),
      timeout_milliseconds := 15000
    ),
    p_user, p_kind);
  return true;
end;
$$;

create or replace function private.send_due_notices()
returns int
language plpgsql
set search_path = ''
as $$
declare
  n     record;
  total int := 0;
begin
  for n in
    select * from private.due_notices((now() at time zone 'America/Argentina/Buenos_Aires')::date) d
    where exists (select 1 from public.push_subscriptions s where s.user_id = d.user_id)
  loop
    if private.send_notice(n.user_id, 'due', n.title, n.body, n.url, n.tag) then total := total + 1; end if;
  end loop;
  return total;
end;
$$;

-- Da de baja los dispositivos que el servicio informó como inexistentes
-- (app desinstalada o permiso quitado) y limpia el registro viejo.
create or replace function private.forget_gone_devices()
returns void
language plpgsql
set search_path = ''
as $$
begin
  delete from public.push_subscriptions s
  using private.push_log l
  join net._http_response r on r.id = l.request_id
  where s.user_id = l.user_id and r.status_code = 200
    and coalesce(r.content::jsonb->'gone', '[]'::jsonb) ? s.endpoint;
  delete from private.push_log where sent_at < now() - interval '2 days';
end;
$$;

-- Aviso de prueba desde la app: usa el mismo camino que los avisos reales.
create or replace function public.send_test_notice()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or not public.mfa_level_ok() then
    raise exception 'No hay sesión' using errcode = '42501';
  end if;
  if exists (select 1 from private.push_log l where l.user_id = me and l.kind = 'test' and l.sent_at > now() - interval '20 seconds') then
    raise exception 'Esperá unos segundos antes de probar de nuevo';
  end if;
  if not private.send_notice(me, 'test', 'Avisos activados', 'Así te vamos a avisar cuando venza un pago.', '/avisos', 'prueba') then
    raise exception 'Este usuario no tiene dispositivos con avisos';
  end if;
end;
$$;
revoke all on function public.send_test_notice() from public, anon;
grant execute on function public.send_test_notice() to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;

commit;

-- ---------- 6. Todos los días a las 9:00 de Argentina (12:00 UTC) ----------
-- Volver a programar con el mismo nombre reemplaza la tarea anterior.
select cron.schedule('avisos-vencimientos', '0 12 * * *', $$ select private.send_due_notices() $$);
select cron.schedule('avisos-limpieza', '30 12 * * *', $$ select private.forget_gone_devices() $$);

-- Que la API vea las columnas y funciones nuevas enseguida.
notify pgrst, 'reload schema';
