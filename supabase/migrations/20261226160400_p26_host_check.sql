-- Phase 2.6, R2: "hosts need a checked ID" (docs/phases/phase-2.6.md §5B.2, decision 6). Forward-only, additive.
--
-- While the setting is on, a plan can only go live when its host's ID was checked (is_verified_host). For every
-- writer: the app, admins, create_plan_for_host. Drafts can be saved, and plans that are live already stay live
-- and can be edited.
--
-- ON for every database, except one that holds the demo data: then hosts with unchecked IDs are part of the
-- data and of the tests. seed.sql turns it off on local and CI (it runs after the migrations). Staging was seeded
-- long ago and its seed never runs again, so this file looks for the seed's first user, by the same fixed id
-- that deploy-staging.yml uses to tell whether staging is seeded. Production never gets the seed.
set local lock_timeout = '3s';

alter table public.app_settings add column hosts_need_checked_id boolean not null default true;
comment on column public.app_settings.hosts_need_checked_id is
  'A plan can only be published when its host''s ID was checked. On by default; seed.sql turns it off for demo data.';
grant update (hosts_need_checked_id) on public.app_settings to authenticated;

update public.app_settings set hosts_need_checked_id = false
 where exists (select 1 from auth.users u
                where u.id = '00000000-0000-4000-8000-000000000001' and u.raw_user_meta_data ->> 'seed' = 'true');

create function private.plans_host_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('published', 'full')
     and (tg_op = 'INSERT' or old.status not in ('published', 'full'))
     -- A missing settings row counts as on.
     and coalesce((select s.hosts_need_checked_id from public.app_settings s where s.id), true)
     and not exists (select 1 from public.profiles h where h.id = new.host_id and h.is_verified_host) then
    raise exception 'host_check_required' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.plans_host_check() from public, anon, authenticated;

create trigger plans_host_check before insert or update of status on public.plans
  for each row execute function private.plans_host_check();

-- For the create page: does the caller have to have their ID checked before a plan can go live?
create function public.get_my_hosting_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
begin
  v_caller := private.require_active_caller();
  return jsonb_build_object(
    'needs_checked_id', coalesce((select s.hosts_need_checked_id from public.app_settings s where s.id), true),
    'checked', v_caller.is_verified_host);
end;
$$;

revoke all on function public.get_my_hosting_status() from public, anon;
grant execute on function public.get_my_hosting_status() to authenticated;
