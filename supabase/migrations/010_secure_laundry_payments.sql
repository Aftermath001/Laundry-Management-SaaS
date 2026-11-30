begin;

-- 010: secure payment access and atomically record order payments.
create index if not exists laundry_payments_order_balance_idx
  on public.laundry_payments (business_id, order_id, status);
create index if not exists laundry_payments_branch_scope_idx
  on public.laundry_payments (business_id, branch_id, status);

-- Payment rows are append-only. Refund/reversal workflows will be added separately.

drop policy if exists "Members with branch access can view payments"
  on public.laundry_payments;
drop policy if exists "Members with branch access can record payments"
  on public.laundry_payments;

create policy "Members with branch access can view payments"
  on public.laundry_payments
  for select to authenticated
  using (
    public.is_business_member(business_id)
    and public.can_access_branch(business_id, branch_id)
  );

-- Do not allow clients to insert payment rows directly. All new payments go
-- through the security-definer function below, which locks the order row.
revoke insert, update, delete on public.laundry_payments from authenticated;
grant select on public.laundry_payments to authenticated;

create or replace function public.record_laundry_payment(
  p_business_id uuid,
  p_order_id uuid,
  p_amount numeric,
  p_method text,
  p_reference text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  existing_order public.laundry_orders%rowtype;
  paid_total numeric(12,2);
  payment_id uuid := gen_random_uuid();
  normalized_method text := lower(trim(coalesce(p_method, '')));
  normalized_reference text := nullif(trim(coalesce(p_reference, '')), '');
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.business_members bm
    where bm.business_id = p_business_id
      and bm.user_id = current_user_id
      and bm.status = 'active'
      and bm.role in ('owner', 'admin', 'manager')
  ) then
    raise exception 'Only business owners, admins, and managers can record payments'
      using errcode = '42501';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Payment amount must be positive and have at most two decimal places'
      using errcode = '22023';
  end if;

  if p_amount > 100000000 then
    raise exception 'Payment amount exceeds the allowed limit' using errcode = '22023';
  end if;

  if normalized_reference is not null and length(normalized_reference) > 120 then
    raise exception 'Payment reference must not exceed 120 characters' using errcode = '22023';
  end if;

  if normalized_method not in ('cash', 'mpesa', 'card', 'bank_transfer', 'other') then
    raise exception 'Unsupported payment method' using errcode = '22023';
  end if;

  select *
    into existing_order
    from public.laundry_orders
   where id = p_order_id
     and business_id = p_business_id
   for update;

  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if existing_order.status = 'cancelled' then
    raise exception 'Payments cannot be recorded against cancelled orders'
      using errcode = '22023';
  end if;

  if not public.can_access_branch(p_business_id, existing_order.branch_id) then
    raise exception 'You do not have access to this order branch'
      using errcode = '42501';
  end if;

  select coalesce(sum(p.amount), 0)
    into paid_total
    from public.laundry_payments p
   where p.order_id = p_order_id
     and p.business_id = p_business_id
     and p.status = 'completed';

  if paid_total + p_amount > existing_order.total_amount then
    raise exception 'Payment exceeds the outstanding order balance. Outstanding balance: %',
      greatest(existing_order.total_amount - paid_total, 0)
      using errcode = '22023';
  end if;

  insert into public.laundry_payments (
    id, business_id, branch_id, order_id, customer_name,
    amount, method, reference, status, created_by
  ) values (
    payment_id, p_business_id, existing_order.branch_id, existing_order.id,
    existing_order.customer_name, p_amount, normalized_method,
    normalized_reference, 'completed', current_user_id
  );

  return payment_id;
end;
$$;

revoke all on function public.record_laundry_payment(uuid, uuid, numeric, text, text)
  from public;
grant execute on function public.record_laundry_payment(uuid, uuid, numeric, text, text)
  to authenticated;

commit;
