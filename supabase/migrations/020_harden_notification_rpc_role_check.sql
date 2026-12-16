-- PostgREST exposes JWT claims as request.jwt.claims (JSON).
-- Keep the legacy single-claim setting as a compatibility fallback.

create or replace function public.claim_notification_events(p_limit integer default 20)
returns setof jsonb language plpgsql security definer set search_path = ''
as $$
declare
  jwt_claims jsonb;
  caller_role text;
begin
  jwt_claims := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  caller_role := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), jwt_claims->>'role', '');
  if caller_role <> 'service_role' then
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
declare
  affected integer;
  jwt_claims jsonb;
  caller_role text;
begin
  jwt_claims := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  caller_role := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), jwt_claims->>'role', '');
  if caller_role <> 'service_role' then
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

revoke all on function public.claim_notification_events(integer) from public, anon, authenticated;
revoke all on function public.acknowledge_notification_event(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_notification_events(integer) to service_role;
grant execute on function public.acknowledge_notification_event(uuid, boolean, text) to service_role;
