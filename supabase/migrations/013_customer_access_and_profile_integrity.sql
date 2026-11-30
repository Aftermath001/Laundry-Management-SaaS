begin;

-- 013: allow business-wide customer visibility for owners/admins while
-- keeping manager/staff visibility limited to customers with accessible orders.
drop policy if exists "Customers visible through accessible orders"
on public.laundry_customers;

create policy "Customers visible to authorized business members"
on public.laundry_customers
for select to authenticated
using (
  public.is_platform_admin()
  or public.has_business_role(business_id, array['owner', 'admin']::text[])
  or (
    public.is_business_member(business_id)
    and exists (
      select 1
      from public.laundry_orders o
      where o.business_id = laundry_customers.business_id
        and o.customer_id = laundry_customers.id
        and public.can_access_branch(o.business_id, o.branch_id)
    )
  )
);

-- Platform administrators need read-only tenant visibility for support dashboards.
drop policy if exists "Members with branch access can view orders"
on public.laundry_orders;
create policy "Members and platform admins can view orders"
on public.laundry_orders
for select to authenticated
using (
  public.is_platform_admin()
  or (
    public.is_business_member(business_id)
    and public.can_access_branch(business_id, branch_id)
  )
);

drop policy if exists "Members with branch access can view payments"
on public.laundry_payments;
create policy "Members and platform admins can view payments"
on public.laundry_payments
for select to authenticated
using (
  public.is_platform_admin()
  or (
    public.is_business_member(business_id)
    and public.can_access_branch(business_id, branch_id)
  )
);

create or replace function public.set_laundry_customer_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $customer_updated_at$
begin
  new.updated_at := now();
  return new;
end;
$customer_updated_at$;

drop trigger if exists laundry_customers_set_updated_at
on public.laundry_customers;
create trigger laundry_customers_set_updated_at
before update on public.laundry_customers
for each row execute function public.set_laundry_customer_updated_at();

-- Keep manually maintained customer profiles intact when an order is created
-- with an already-known phone number.
create or replace function public.sync_laundry_order_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized text;
  customer uuid;
begin
  normalized := regexp_replace(coalesce(new.customer_phone, ''), '[^0-9]', '', 'g');
  if normalized = '' then
    new.customer_id := null;
    return new;
  end if;

  insert into public.laundry_customers (
    business_id, full_name, phone, phone_normalized
  ) values (
    new.business_id, trim(new.customer_name), trim(new.customer_phone), normalized
  )
  on conflict (business_id, phone_normalized) do update
    set updated_at = now()
  returning id into customer;

  new.customer_id := customer;
  return new;
end;
$$;

commit;
