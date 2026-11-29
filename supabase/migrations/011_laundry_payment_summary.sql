begin;

-- 011: authoritative financial totals and outstanding-order balances.
create or replace function public.get_laundry_payment_summary(
  p_business_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  total_collected numeric(12,2) := 0;
  total_outstanding numeric(12,2) := 0;
  outstanding_orders jsonb := '[]'::jsonb;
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
    raise exception 'You do not have permission to view business payment summaries'
      using errcode = '42501';
  end if;

  select coalesce(sum(p.amount), 0)::numeric(12,2)
    into total_collected
    from public.laundry_payments p
   where p.business_id = p_business_id
     and p.status = 'completed'
     and public.can_access_branch(p_business_id, p.branch_id);

  with order_balances as (
    select
      o.id,
      o.order_number,
      o.branch_id,
      o.customer_name,
      o.customer_phone,
      o.status,
      o.total_amount,
      o.created_at,
      coalesce(
        sum(p.amount) filter (where p.status = 'completed'),
        0
      )::numeric(12,2) as paid_amount
    from public.laundry_orders o
    left join public.laundry_payments p
      on p.order_id = o.id
     and p.business_id = o.business_id
     and public.can_access_branch(p_business_id, p.branch_id)
    where o.business_id = p_business_id
      and o.status <> 'cancelled'
      and public.can_access_branch(p_business_id, o.branch_id)
    group by o.id
  )
  select
    coalesce(sum(greatest(ob.total_amount - ob.paid_amount, 0)), 0)::numeric(12,2),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', ob.id,
          'order_number', ob.order_number,
          'branch_id', ob.branch_id,
          'customer_name', ob.customer_name,
          'customer_phone', ob.customer_phone,
          'status', ob.status,
          'total_amount', ob.total_amount,
          'paid_amount', ob.paid_amount,
          'outstanding_amount', greatest(ob.total_amount - ob.paid_amount, 0)
        )
        order by ob.created_at desc
      ) filter (where ob.total_amount - ob.paid_amount > 0.009),
      '[]'::jsonb
    )
  into total_outstanding, outstanding_orders
  from order_balances ob;

  return jsonb_build_object(
    'total_collected', total_collected,
    'total_outstanding', total_outstanding,
    'outstanding_orders', outstanding_orders
  );
end;
$$;

revoke all on function public.get_laundry_payment_summary(uuid) from public;
grant execute on function public.get_laundry_payment_summary(uuid) to authenticated;

commit;
