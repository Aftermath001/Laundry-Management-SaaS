begin;

-- 014: update customer identity and propagate phone changes to linked orders atomically.
create or replace function public.update_laundry_customer_profile(
  p_business_id uuid,
  p_customer_id uuid,
  p_full_name text,
  p_phone text,
  p_email text,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = ''
as $customer_profile_update$
declare
  normalized_phone text;
  previous_normalized_phone text;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.has_business_role(
    p_business_id,
    array['owner', 'admin']::text[]
  ) then
    raise exception 'Only business owners and admins can edit customer records'
      using errcode = '42501';
  end if;

  if nullif(trim(coalesce(p_full_name, '')), '') is null
     or nullif(trim(coalesce(p_phone, '')), '') is null then
    raise exception 'Customer name and phone are required'
      using errcode = '22023';
  end if;

  normalized_phone := regexp_replace(p_phone, '[^0-9]', '', 'g');
  if normalized_phone = '' then
    raise exception 'Enter a valid customer phone number'
      using errcode = '22023';
  end if;

  select phone_normalized
    into previous_normalized_phone
  from public.laundry_customers
  where id = p_customer_id
    and business_id = p_business_id
  for update;

  if not found then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;

  update public.laundry_customers
  set full_name = trim(p_full_name),
      phone = trim(p_phone),
      phone_normalized = normalized_phone,
      email = nullif(trim(coalesce(p_email, '')), ''),
      notes = nullif(trim(coalesce(p_notes, '')), '')
  where id = p_customer_id
    and business_id = p_business_id;

  -- Keep historical orders attached to this customer when their contact number changes.
  -- The existing order sync trigger resolves the new number to this same customer row.
  if previous_normalized_phone <> normalized_phone then
    update public.laundry_orders
    set customer_phone = trim(p_phone)
    where business_id = p_business_id
      and customer_id = p_customer_id;
  end if;
end;
$customer_profile_update$;

revoke all on function public.update_laundry_customer_profile(
  uuid, uuid, text, text, text, text
) from public;

grant execute on function public.update_laundry_customer_profile(
  uuid, uuid, text, text, text, text
) to authenticated;

commit;
