-- 009: categorize services and preserve category snapshots on order items
begin;

alter table public.laundry_services
  drop constraint if exists laundry_services_unit_check,
  add constraint laundry_services_unit_check
    check (unit in ('item','kg','load','pair','set','seat','sq_ft'));

alter table public.laundry_order_items
  drop constraint if exists laundry_order_items_unit_check,
  add constraint laundry_order_items_unit_check
    check (unit in ('item','kg','load','pair','set','seat','sq_ft'));

alter table public.laundry_services
  add column category text not null default 'General Laundry';

alter table public.laundry_order_items
  add column category text not null default 'General Laundry';

update public.laundry_services
set category = case
  when lower(name) ~ '(suit|blazer|dry clean|trench|wedding gown|dress shirt|leather)' then 'Dry Cleaning'
  when lower(name) ~ '(duvet|blanket|bedsheet|pillow|mattress|bed cover)' then 'Bedding & Linen'
  when lower(name) ~ '(curtain|sheer)' then 'Curtains'
  when lower(name) ~ '(shoe|sneaker)' then 'Footwear'
  when lower(name) ~ '(carpet|sofa|seat|upholstery)' then 'Home & Upholstery'
  else 'General Laundry'
end;

update public.laundry_order_items oi
set category = s.category
from public.laundry_services s
where s.id = oi.service_id
  and s.business_id = oi.business_id;

create or replace function public.set_laundry_order_item_category()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select s.category
    into new.category
  from public.laundry_services s
  where s.id = new.service_id
    and s.business_id = new.business_id;

  if new.category is null then
    raise exception 'Selected service could not be found' using errcode = '23503';
  end if;

  return new;
end;
$$;

create trigger laundry_order_items_category_snapshot
before insert or update of service_id, business_id
on public.laundry_order_items
for each row
execute function public.set_laundry_order_item_category();

commit;
