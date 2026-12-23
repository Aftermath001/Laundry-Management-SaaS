-- Preserve notification order for each laundry order across all event types.
-- Only the oldest non-terminal event for an order can be claimed at a time.
create or replace function public.claim_notification_events(p_limit integer default 20)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  jwt_claims jsonb;
  caller_role text;
begin
  jwt_claims := coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb,
    '{}'::jsonb
  );
  caller_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    jwt_claims->>'role',
    ''
  );

  if caller_role <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  update private.notification_outbox
     set status = 'dead',
         locked_until = null,
         last_error = coalesce(last_error, 'Delivery lease expired after maximum attempts.')
   where status = 'processing'
     and locked_until < now()
     and attempt_count >= 8;

  return query
  with candidates as (
    select o.id
      from private.notification_outbox o
     where o.attempt_count < 8
       and o.available_at <= now()
       and (
         o.status = 'pending'
         or (o.status = 'processing' and o.locked_until < now())
       )
       and not exists (
         select 1
           from private.notification_outbox earlier
          where earlier.business_id = o.business_id
            and coalesce(nullif(earlier.payload->>'order_id', ''), earlier.aggregate_id::text)
                = coalesce(nullif(o.payload->>'order_id', ''), o.aggregate_id::text)
            and earlier.status in ('pending', 'processing')
            and (earlier.created_at, earlier.id) < (o.created_at, o.id)
       )
     order by o.created_at, o.id
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 20), 100))
  ),
  claimed as (
    update private.notification_outbox o
       set status = 'processing',
           attempt_count = o.attempt_count + 1,
           locked_until = now() + interval '3 minutes'
      from candidates c
     where o.id = c.id
    returning o.id, o.business_id, o.event_type, o.aggregate_type,
      o.aggregate_id, o.payload, o.attempt_count, o.created_at
  )
  select jsonb_build_object(
    'id', c.id,
    'business_id', c.business_id,
    'event_type', c.event_type,
    'aggregate_type', c.aggregate_type,
    'aggregate_id', c.aggregate_id,
    'payload', c.payload,
    'attempt_count', c.attempt_count,
    'created_at', c.created_at
  )
    from claimed c
   order by c.created_at, c.id;
end;
$$;

revoke all on function public.claim_notification_events(integer)
  from public, anon, authenticated;
grant execute on function public.claim_notification_events(integer)
  to service_role;
