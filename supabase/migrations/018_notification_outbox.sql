create schema if not exists private;

revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  event_type text not null check (event_type in ('order.created', 'order.status_changed', 'payment.received')),
  aggregate_type text not null check (aggregate_type in ('order', 'payment')),
  aggregate_id uuid not null,
  idempotency_key text not null unique,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'dead')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  available_at timestamptz not null default now(),
  locked_until timestamptz,
  delivered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

create index if not exists notification_outbox_claim_idx
  on private.notification_outbox (status, available_at, created_at)
  where status in ('pending', 'processing');
create index if not exists notification_outbox_business_created_idx
  on private.notification_outbox (business_id, created_at desc);

alter table private.notification_outbox enable row level security;
revoke all on private.notification_outbox from public, anon, authenticated, service_role;

create or replace function private.enqueue_order_notification()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  event_key text;
begin
  if old.status is distinct from new.status then
    event_key := 'order.status_changed:' || new.id::text || ':' ||
      new.status || ':' || txid_current()::text;
    insert into private.notification_outbox (
      business_id, event_type, aggregate_type, aggregate_id, idempotency_key, payload
    ) values (
      new.business_id, 'order.status_changed', 'order', new.id, event_key,
      jsonb_build_object(
        'order_id', new.id, 'order_number', new.order_number,
        'customer_name', new.customer_name, 'customer_phone', new.customer_phone,
        'status', new.status
      )
    ) on conflict (idempotency_key) do nothing;
  end if;
  return new;
end;
$$;

create trigger laundry_order_notification_status
after update of status on public.laundry_orders
for each row when (old.status is distinct from new.status)
execute function private.enqueue_order_notification();

create or replace function private.enqueue_order_created_from_items()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  target_order record;
  order_row public.laundry_orders%rowtype;
  item_payload jsonb;
begin
  for target_order in
    select distinct ni.order_id, ni.business_id from inserted_items ni
  loop
    select * into order_row
      from public.laundry_orders o
     where o.id = target_order.order_id and o.business_id = target_order.business_id;
    if not found then continue; end if;

    select coalesce(jsonb_agg(jsonb_build_object(
      'service_name', oi.service_name, 'quantity', oi.quantity, 'unit', oi.unit,
      'unit_price', oi.unit_price, 'line_total', oi.line_total
    ) order by oi.created_at, oi.id), '[]'::jsonb)
      into item_payload
      from public.laundry_order_items oi
     where oi.order_id = order_row.id and oi.business_id = order_row.business_id;

    insert into private.notification_outbox (
      business_id, event_type, aggregate_type, aggregate_id, idempotency_key, payload
    ) values (
      order_row.business_id, 'order.created', 'order', order_row.id,
      'order.created:' || order_row.id::text,
      jsonb_build_object(
        'order_id', order_row.id, 'order_number', order_row.order_number,
        'customer_name', order_row.customer_name, 'customer_phone', order_row.customer_phone,
        'total_amount', order_row.total_amount, 'status', order_row.status, 'items', item_payload
      )
    ) on conflict (idempotency_key) do update set payload = excluded.payload;
  end loop;
  return null;
end;
$$;

create trigger laundry_order_notification_created
after insert on public.laundry_order_items
referencing new table as inserted_items
for each statement execute function private.enqueue_order_created_from_items();

create or replace function private.enqueue_payment_notification()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  order_row public.laundry_orders%rowtype;
  paid_total numeric(12,2);
begin
  if new.status <> 'completed' then return new; end if;
  if tg_op = 'UPDATE' and old.status is not distinct from new.status then return new; end if;

  select * into order_row from public.laundry_orders
   where id = new.order_id and business_id = new.business_id;
  if not found then return new; end if;

  select coalesce(sum(p.amount), 0) into paid_total
    from public.laundry_payments p
   where p.order_id = new.order_id and p.business_id = new.business_id
     and p.status = 'completed';

  insert into private.notification_outbox (
    business_id, event_type, aggregate_type, aggregate_id, idempotency_key, payload
  ) values (
    new.business_id, 'payment.received', 'payment', new.id,
    'payment.received:' || new.id::text,
    jsonb_build_object(
      'payment_id', new.id, 'order_id', order_row.id,
      'order_number', order_row.order_number,
      'customer_name', coalesce(new.customer_name, order_row.customer_name),
      'customer_phone', order_row.customer_phone, 'amount', new.amount,
      'method', new.method, 'reference', new.reference, 'paid_at', new.paid_at,
      'order_total', order_row.total_amount, 'paid_total', paid_total,
      'balance', greatest(order_row.total_amount - paid_total, 0)
    )
  ) on conflict (idempotency_key) do nothing;
  return new;
end;
$$;

create trigger laundry_payment_notification_received
after insert or update of status on public.laundry_payments
for each row when (new.status = 'completed')
execute function private.enqueue_payment_notification();

create or replace function public.claim_notification_events(p_limit integer default 20)
returns setof jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  update private.notification_outbox
     set status = 'dead', locked_until = null,
         last_error = coalesce(last_error, 'Delivery lease expired after maximum attempts.')
   where status = 'processing' and locked_until < now() and attempt_count >= 8;

  return query
  with candidates as (
    select o.id from private.notification_outbox o
     where o.attempt_count < 8 and o.available_at <= now()
       and (o.status = 'pending' or (o.status = 'processing' and o.locked_until < now()))
     order by o.created_at for update skip locked
     limit greatest(1, least(coalesce(p_limit, 20), 100))
  ), claimed as (
    update private.notification_outbox o
       set status = 'processing', attempt_count = o.attempt_count + 1,
           locked_until = now() + interval '3 minutes'
      from candidates c where o.id = c.id
    returning o.id, o.business_id, o.event_type, o.aggregate_type,
      o.aggregate_id, o.payload, o.attempt_count, o.created_at
  )
  select jsonb_build_object(
    'id', c.id, 'business_id', c.business_id, 'event_type', c.event_type,
    'aggregate_type', c.aggregate_type, 'aggregate_id', c.aggregate_id,
    'payload', c.payload, 'attempt_count', c.attempt_count, 'created_at', c.created_at
  ) from claimed c order by c.created_at;
end;
$$;

create or replace function public.acknowledge_notification_event(
  p_event_id uuid, p_success boolean, p_error text default null
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare affected integer;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  if p_success then
    update private.notification_outbox
       set status = 'sent', delivered_at = now(), locked_until = null, last_error = null
     where id = p_event_id and status = 'processing';
  else
    update private.notification_outbox
       set status = case when attempt_count >= 8 then 'dead' else 'pending' end,
           available_at = now() + make_interval(secs =>
             least(3600, 30 * power(2, greatest(attempt_count - 1, 0))::integer)),
           locked_until = null,
           last_error = left(coalesce(nullif(trim(p_error), ''), 'Delivery failed.'), 2000)
     where id = p_event_id and status = 'processing';
  end if;
  get diagnostics affected = row_count;
  return affected = 1;
end;
$$;

revoke all on function private.enqueue_order_notification() from public, anon, authenticated;
revoke all on function private.enqueue_order_created_from_items() from public, anon, authenticated;
revoke all on function private.enqueue_payment_notification() from public, anon, authenticated;
revoke all on function public.claim_notification_events(integer) from public, anon, authenticated;
revoke all on function public.acknowledge_notification_event(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_notification_events(integer) to service_role;
grant execute on function public.acknowledge_notification_event(uuid, boolean, text) to service_role;
