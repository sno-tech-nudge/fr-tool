-- "Forgot password" on the sign-in page first asks whether the email belongs
-- to someone who may use the tool. Answers only yes/no; callable before
-- signing in. Idempotent.
create or replace function public.fr_email_has_access(p_email text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.employees e
    where lower(e.email) = lower(btrim(p_email))
      and e.is_active
      and (
        e.erp_role = 'super_admin'
        or (e.erp_role = 'manager' and e.managed_module = 'fundraising')
        or exists (select 1 from public.fr_team_members t
                   where t.user_id = e.id and t.is_active and t.deleted_at is null)
      )
  )
$$;
revoke all on function public.fr_email_has_access(text) from public;
grant execute on function public.fr_email_has_access(text) to anon, authenticated;

-- Check: select public.fr_email_has_access('achintya.rao@thenudge.org');  -- true

-- The sign-in account (auth user) for an email, for the fr-set-password Edge
-- Function only. Not callable from the browser.
create or replace function public.fr_auth_user_id(p_email text)
returns uuid language sql stable security definer set search_path = public, auth as $$
  select u.id from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1
$$;
revoke all on function public.fr_auth_user_id(text) from public, anon, authenticated;
grant execute on function public.fr_auth_user_id(text) to service_role;
