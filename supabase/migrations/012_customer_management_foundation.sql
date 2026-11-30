begin;

-- 012: reusable, business-scoped customer records with historical order linking.
create table public.laundry_customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  full_name text not null,
  phone text not null,
  phone_normalized text not null,
  email text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint laundry_customers_phone_unique unique (business_id, phone_normalized),
  constraint laundry_customers_name_nonempty check (length(trim(full_name)) > 0),
  constraint laundry_customers_phone_nonempty check (length(trim(phone)) > 0)
);

create index laundry_customers_business_name_idx
  on public.laundry_customers(business_id, full_name);
create index laundry_customers_business_phone_idx
  on public.laundry_customers(business_id, phone_normalized);

alter table public.laundry_orders
  add column customer_id uuid references public.laundry_customers(id) on delete set null;
create index laundry_orders_customer_idx
  on public.laundry_orders(business_id, customer_id, created_at desc);

alter table public.laundry_customers enable row level security;
grant select, insert, update on public.laundry_customers to authenticated;

create policy "Customers visible through accessible orders"
on public.laundry_customers
for select to authenticated
using (
  (
    public.is_business_member(business_id)
    and exists (
      select 1 from public.laundry_orders o
      where o.business_id = laundry_customers.business_id
        and o.customer_id = laundry_customers.id
        and public.can_access_branch(o.business_id, o.branch_id)
    )
  )
  or public.is_platform_admin()
);

create policy "Business admins can create customers"
on public.laundry_customers
for insert to authenticated
with check (
  public.has_business_role(business_id, array['owner','admin']::text[])
);

create policy "Business admins can update customers"
on public.laundry_customers
for update to authenticated
using (public.has_business_role(business_id, array['owner','admin']::text[]))
with check (public.has_business_role(business_id, array['owner','admin']::text[]));

-- Normalize phones by stripping non-digits only. This intentionally avoids
-- guessing country codes or rewriting historical customer phone values.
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
    set full_name = excluded.full_name,
        phone = excluded.phone,
        updated_at = now()
  returning id into customer;

  new.customer_id := customer;
  return new;
end;
$$;

create trigger laundry_orders_customer_sync
before insert or update of business_id, customer_name, customer_phone
on public.laundry_orders
for each row execute function public.sync_laundry_order_customer();

-- Link historical orders while preserving their original customer snapshots.
insert into public.laundry_customers (business_id, full_name, phone, phone_normalized)
select distinct on (business_id, normalized_phone)
  business_id, trim(customer_name), trim(customer_phone), normalized_phone
from (
  select o.business_id, o.customer_name, o.customer_phone,
         regexp_replace(coalesce(o.customer_phone, ''), '[^0-9]', '', 'g') as normalized_phone,
         o.created_at
  from public.laundry_orders o
) historical
where normalized_phone <> ''
order by business_id, normalized_phone, created_at desc
on conflict (business_id, phone_normalized) do nothing;

update public.laundry_orders o
set customer_id = c.id
from public.laundry_customers c
where o.business_id = c.business_id
  and regexp_replace(coalesce(o.customer_phone, ''), '[^0-9]', '', 'g') = c.phone_normalized
  and o.customer_id is null;

commit;
