begin;

-- Secure team directory and membership access management.
-- Only business owners/admins can read the directory or change member access.

create or replace function public.get_business_team_members(p_business_id uuid)
returns table (
  member_id uuid,
  user_id uuid,
  email text,
  full_name text,
  role text,
  status text,
  created_at timestamptz,
  branches jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.has_business_role(p_business_id, array['owner', 'admin']::text[]) then
    raise exception 'Only business owners and admins can view team members' using errcode = '42501';
  end if;

  return query
  select
    bm.id,
    bm.user_id,
    u.email::text,
    coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')::text,
    bm.role,
    bm.status,
    bm.created_at,
    coalesce(
      jsonb_agg(
        jsonb_build_object('id', b.id, 'name', b.name, 'code', b.code)
        order by b.name
      ) filter (where b.id is not null),
      '[]'::jsonb
    )
  from public.business_members bm
  join auth.users u on u.id = bm.user_id
  left join public.branch_members brm
    on brm.business_id = bm.business_id
   and brm.user_id = bm.user_id
  left join public.branches b
    on b.id = brm.branch_id
   and b.business_id = bm.business_id
  where bm.business_id = p_business_id
  group by bm.id, bm.user_id, u.email, u.raw_user_meta_data, bm.role, bm.status, bm.created_at
  order by bm.created_at;
end;
$$;

create or replace function public.update_business_member_access(
  p_business_id uuid,
  p_member_id uuid,
  p_role text,
  p_branch_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role text;
  target public.business_members%rowtype;
  requested_branch_count integer;
  valid_branch_count integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select bm.role into actor_role
  from public.business_members bm
  where bm.business_id = p_business_id
    and bm.user_id = (select auth.uid())
    and bm.status = 'active';

  if actor_role not in ('owner', 'admin') or actor_role is null then
    raise exception 'Only business owners and admins can manage team access' using errcode = '42501';
  end if;

  select * into target
  from public.business_members bm
  where bm.id = p_member_id and bm.business_id = p_business_id
  for update;

  if not found then
    raise exception 'Team member not found' using errcode = 'P0002';
  end if;

  if target.role = 'owner' or target.user_id = (select auth.uid()) then
    raise exception 'You cannot change the business owner or your own access' using errcode = '42501';
  end if;

  if target.role = 'admin' and actor_role <> 'owner' then
    raise exception 'Only the business owner can change an administrator' using errcode = '42501';
  end if;

  if p_role not in ('admin', 'manager', 'staff') then
    raise exception 'Invalid team role' using errcode = '22023';
  end if;

  if p_role = 'admin' and actor_role <> 'owner' then
    raise exception 'Only the business owner can assign administrator access' using errcode = '42501';
  end if;

  requested_branch_count := coalesce(cardinality(p_branch_ids), 0);
  if p_role = 'admin' and requested_branch_count <> 0 then
    raise exception 'Administrators have business-wide access and must not have branch assignments' using errcode = '22023';
  end if;
  if p_role in ('manager', 'staff') and requested_branch_count = 0 then
    raise exception 'Select at least one branch for this role' using errcode = '22023';
  end if;

  select count(*) into valid_branch_count
  from public.branches b
  where b.business_id = p_business_id
    and b.status = 'active'
    and b.id = any(coalesce(p_branch_ids, array[]::uuid[]));

  if valid_branch_count <> requested_branch_count then
    raise exception 'One or more selected branches are invalid or inactive' using errcode = '22023';
  end if;

  update public.business_members
  set role = p_role
  where id = p_member_id and business_id = p_business_id;

  delete from public.branch_members
  where business_id = p_business_id and user_id = target.user_id;

  if p_role in ('manager', 'staff') then
    insert into public.branch_members (business_id, branch_id, user_id, assigned_by, status)
    select p_business_id, branch_id, target.user_id, (select auth.uid()), target.status
    from unnest(p_branch_ids) as selected(branch_id);
  end if;
end;
$$;

create or replace function public.set_business_member_status(
  p_business_id uuid,
  p_member_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role text;
  target public.business_members%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select bm.role into actor_role
  from public.business_members bm
  where bm.business_id = p_business_id
    and bm.user_id = (select auth.uid())
    and bm.status = 'active';

  if actor_role not in ('owner', 'admin') or actor_role is null then
    raise exception 'Only business owners and admins can manage team access' using errcode = '42501';
  end if;

  if p_status not in ('active', 'suspended') then
    raise exception 'Invalid membership status' using errcode = '22023';
  end if;

  select * into target
  from public.business_members bm
  where bm.id = p_member_id and bm.business_id = p_business_id
  for update;

  if not found then
    raise exception 'Team member not found' using errcode = 'P0002';
  end if;

  if target.role = 'owner' or target.user_id = (select auth.uid()) then
    raise exception 'You cannot suspend the business owner or your own access' using errcode = '42501';
  end if;

  if target.role = 'admin' and actor_role <> 'owner' then
    raise exception 'Only the business owner can manage an administrator' using errcode = '42501';
  end if;

  update public.business_members
  set status = p_status
  where id = p_member_id and business_id = p_business_id;

  -- Branch access is checked independently by is_branch_member(); mirror the
  -- membership state so a suspended user cannot keep branch-level access.
  update public.branch_members
  set status = p_status, updated_at = now()
  where business_id = p_business_id and user_id = target.user_id;
end;
$$;

revoke all on function public.get_business_team_members(uuid) from public;
revoke all on function public.update_business_member_access(uuid, uuid, text, uuid[]) from public;
revoke all on function public.set_business_member_status(uuid, uuid, text) from public;

grant execute on function public.get_business_team_members(uuid) to authenticated;
grant execute on function public.update_business_member_access(uuid, uuid, text, uuid[]) to authenticated;
grant execute on function public.set_business_member_status(uuid, uuid, text) to authenticated;

commit;
