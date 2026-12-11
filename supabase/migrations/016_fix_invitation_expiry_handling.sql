begin;

create or replace function public.accept_business_invitation(invitation_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation public.business_invitations%rowtype;
  current_user_id uuid := (select auth.uid());
  current_email text;
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  select lower(u.email) into current_email
  from auth.users u
  where u.id = current_user_id
    and u.email_confirmed_at is not null;

  if current_email is null then
    raise exception 'A verified account email is required';
  end if;

  select * into invitation
  from public.business_invitations bi
  where bi.token_hash = invitation_token_hash
  for update;

  if not found or invitation.status <> 'pending' then
    raise exception 'Invitation is invalid or has already been used';
  end if;

  if invitation.expires_at <= now() then
    update public.business_invitations
    set status = 'expired'
    where id = invitation.id;

    return jsonb_build_object('error', 'invitation_expired');
  end if;

  if lower(invitation.email) <> current_email then
    raise exception 'Sign in with the email address that received this invitation';
  end if;

  if exists (
    select 1 from public.business_members bm
    where bm.business_id = invitation.business_id
      and bm.user_id = current_user_id
  ) then
    raise exception 'You already belong to this business';
  end if;

  insert into public.business_members (business_id, user_id, role, status)
  values (invitation.business_id, current_user_id, invitation.role, 'active');

  if invitation.branch_id is not null then
    insert into public.branch_members (
      business_id, branch_id, user_id, assigned_by, status
    )
    values (
      invitation.business_id,
      invitation.branch_id,
      current_user_id,
      invitation.invited_by,
      'active'
    );
  end if;

  update public.business_invitations
  set status = 'accepted', accepted_at = now()
  where id = invitation.id;

  return jsonb_build_object(
    'business_id', invitation.business_id,
    'role', invitation.role,
    'branch_id', invitation.branch_id
  );
end;
$$;

revoke all on function public.accept_business_invitation(text) from public;
grant execute on function public.accept_business_invitation(text) to authenticated;

commit;
