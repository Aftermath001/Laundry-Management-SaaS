begin;

create or replace function public.update_laundry_order(
  p_business_id uuid,
  p_order_id uuid,
  p_branch_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_items jsonb,
  p_due_at timestamptz default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  existing_order public.laundry_orders%rowtype;
  item_count integer;
  valid_item_count integer;
  calculated_total numeric(12,2);
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.business_members bm
    where bm.business_id = p_business_id
      and bm.user_id = current_user_id
      and bm.status = 'active'
      and bm.role in ('owner', 'admin', 'manager')
  ) then
    raise exception 'Only business owners, admins, and managers can edit orders' using errcode = '42501';
  end if;

  select * into existing_order
  from public.laundry_orders
  where id = p_order_id and business_id = p_business_id
  for update;

  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if existing_order.status in ('collected', 'delivered', 'cancelled') then
    raise exception 'Completed or cancelled orders cannot be edited' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.branches b
    where b.id = p_branch_id
      and b.business_id = p_business_id
      and b.status = 'active'
  ) then
    raise exception 'Branch not found or inactive' using errcode = '22023';
  end if;

  if not public.can_access_branch(p_business_id, p_branch_id) then
    raise exception 'You do not have access to this branch' using errcode = '42501';
  end if;

  if nullif(trim(p_customer_name), '') is null
     or nullif(trim(p_customer_phone), '') is null then
    raise exception 'Customer name and phone are required' using errcode = '22023';
  end if;

  if p_items is null or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50 then
    raise exception 'An order must contain between 1 and 50 items' using errcode = '22023';
  end if;

  select count(*) into item_count
  from jsonb_to_recordset(p_items) as item(service_id uuid, quantity numeric)
  where item.service_id is not null
    and item.quantity > 0
    and item.quantity <= 100000
    and item.quantity = round(item.quantity, 2);

  if item_count <> jsonb_array_length(p_items) then
    raise exception 'Each order item requires a valid service and positive quantity with at most two decimals' using errcode = '22023';
  end if;

  select count(*) into valid_item_count
  from jsonb_to_recordset(p_items) as item(service_id uuid, quantity numeric)
  join public.laundry_services s
    on s.id = item.service_id
   and s.business_id = p_business_id
   and s.is_active = true;

  if valid_item_count <> item_count then
    raise exception 'One or more selected services are unavailable' using errcode = '22023';
  end if;

  select coalesce(sum(round(item.quantity * s.unit_price, 2)), 0)
  into calculated_total
  from jsonb_to_recordset(p_items) as item(service_id uuid, quantity numeric)
  join public.laundry_services s
    on s.id = item.service_id
   and s.business_id = p_business_id
   and s.is_active = true;

  if exists (
    select 1 from public.laundry_payments p
    where p.order_id = p_order_id
  ) and (
    calculated_total <> existing_order.total_amount
    or p_branch_id <> existing_order.branch_id
  ) then
    raise exception 'This order has payment records. Its total or branch cannot be changed; reconcile the payment first.' using errcode = '22023';
  end if;

  update public.laundry_orders
  set branch_id = p_branch_id,
      customer_name = trim(p_customer_name),
      customer_phone = trim(p_customer_phone),
      due_at = p_due_at,
      notes = nullif(trim(coalesce(p_notes, '')), ''),
      total_amount = calculated_total,
      updated_at = now()
  where id = p_order_id and business_id = p_business_id;

  delete from public.laundry_order_items
  where order_id = p_order_id and business_id = p_business_id;

  insert into public.laundry_order_items (
    order_id, business_id, service_id, service_name, unit, quantity, unit_price
  )
  select
    p_order_id, p_business_id, s.id, s.name, s.unit, item.quantity, s.unit_price
  from jsonb_to_recordset(p_items) as item(service_id uuid, quantity numeric)
  join public.laundry_services s
    on s.id = item.service_id
   and s.business_id = p_business_id
   and s.is_active = true;

  return p_order_id;
end;
$$;

revoke all on function public.update_laundry_order(uuid, uuid, uuid, text, text, jsonb, timestamptz, text) from public;
grant execute on function public.update_laundry_order(uuid, uuid, uuid, text, text, jsonb, timestamptz, text) to authenticated;

commit;
