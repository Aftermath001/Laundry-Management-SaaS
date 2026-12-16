-- Order creation inserts the order row before its line items inside
-- create_laundry_order(). Build the notification only after the complete
-- INSERT statement for laundry_order_items so the payload includes every item.

drop trigger if exists laundry_order_notification_created on public.laundry_orders;

create or replace function private.enqueue_order_created_from_items()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_order record;
  order_row public.laundry_orders%rowtype;
  item_payload jsonb;
begin
  for target_order in
    select distinct ni.order_id, ni.business_id
      from inserted_items ni
  loop
    select *
      into order_row
      from public.laundry_orders o
     where o.id = target_order.order_id
       and o.business_id = target_order.business_id;

    if not found then
      continue;
    end if;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'service_name', oi.service_name,
          'quantity', oi.quantity,
          'unit', oi.unit,
          'unit_price', oi.unit_price,
          'line_total', oi.line_total
        ) order by oi.created_at, oi.id
      ),
      '[]'::jsonb
    )
      into item_payload
      from public.laundry_order_items oi
     where oi.order_id = order_row.id
       and oi.business_id = order_row.business_id;

    insert into private.notification_outbox (
      business_id, event_type, aggregate_type, aggregate_id,
      idempotency_key, payload
    )
    values (
      order_row.business_id,
      'order.created',
      'order',
      order_row.id,
      'order.created:' || order_row.id::text,
      jsonb_build_object(
        'order_id', order_row.id,
        'order_number', order_row.order_number,
        'customer_name', order_row.customer_name,
        'customer_phone', order_row.customer_phone,
        'total_amount', order_row.total_amount,
        'status', order_row.status,
        'items', item_payload
      )
    )
    on conflict (idempotency_key)
    do update set payload = excluded.payload;
  end loop;

  return null;
end;
$$;

create trigger laundry_order_notification_created
after insert on public.laundry_order_items
referencing new table as inserted_items
for each statement
execute function private.enqueue_order_created_from_items();

revoke all on function private.enqueue_order_created_from_items()
  from public, anon, authenticated;
