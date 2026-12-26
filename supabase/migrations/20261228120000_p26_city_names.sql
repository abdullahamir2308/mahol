-- Phase 2.6, R7: from the review of the city list. Forward-only, additive (expand).
--  1. admin_add_city refuses a city whose name or spelling belongs to a city on the list ("Pindi" is Rawalpindi).
--  2. City requests: no invisible or text-direction characters and no "/" in the name.
set local lock_timeout = '3s';

-- 1 ===========================================================================================
-- As in 20261228100200, plus the comparison with every name and spelling, and the same characters refused as in 2.
create or replace function public.admin_add_city(
  p_name_en text,
  p_name_ur text,
  p_region text,
  p_aliases text[] default '{}',
  p_request_key text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.profiles;
  v_en text := regexp_replace(btrim(coalesce(p_name_en, '')), '\s+', ' ', 'g');
  v_ur text := regexp_replace(btrim(coalesce(p_name_ur, '')), '\s+', ' ', 'g');
  v_slug text := btrim(regexp_replace(lower(v_en), '[^a-z0-9]+', '-', 'g'), '-');
  v_aliases text[] := array(select distinct btrim(a) from unnest(coalesce(p_aliases, '{}')) a where btrim(a) <> '');
  v_id uuid;
  v_requests integer := 0;
begin
  v_admin := private.require_admin();
  if v_slug = '' or char_length(v_slug) > 40 or char_length(v_en) > 80 or char_length(v_ur) not between 1 and 80
     or p_region is null or (v_en || v_ur || array_to_string(v_aliases, '')) ~ '[<>[:cntrl:]\u200B-\u200F\u202A-\u202E\u2060-\u2069]' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- One at a time, so two admins can't add the same place side by side.
  perform pg_advisory_xact_lock(hashtextextended('admin_add_city', 0));
  if exists (
    select 1
      from public.cities c
     cross join lateral unnest(array[c.name_en, c.name_ur] || c.aliases) as known (name)
      join unnest(array[v_en, v_ur] || v_aliases) as added (name)
        on private.city_name_key(known.name) = private.city_name_key(added.name)
     where private.city_name_key(added.name) <> ''
  ) then
    raise exception 'city_exists' using errcode = '23505';
  end if;
  begin
    insert into public.cities (slug, name_en, name_ur, region, aliases, is_live)
    values (v_slug, v_en, v_ur, p_region, v_aliases, true)
    returning id into v_id;
  exception
    when unique_violation then raise exception 'city_exists' using errcode = '23505';
    when check_violation then raise exception 'invalid_input' using errcode = '22023';
  end;
  if p_request_key is not null then
    delete from public.city_requests r where r.name_key = p_request_key;
    get diagnostics v_requests = row_count;
  end if;
  perform private.write_audit(v_admin.id, 'cities.insert', 'cities', v_id,
    jsonb_build_object('key', v_slug, 'people', v_requests));
  return v_id;
end;
$$;

-- 2 ===========================================================================================
-- Names saved before the rule: take the characters out; what is no name any more goes.
update public.city_requests r
   set name = btrim(regexp_replace(regexp_replace(translate(r.name, '/', ' '),
         '[\u200B-\u200F\u202A-\u202E\u2060-\u2069]', '', 'g'), '\s+', ' ', 'g'))
 where r.name ~ '[/\u200B-\u200F\u202A-\u202E\u2060-\u2069]'
   and char_length(btrim(regexp_replace(regexp_replace(translate(r.name, '/', ' '),
         '[\u200B-\u200F\u202A-\u202E\u2060-\u2069]', '', 'g'), '\s+', ' ', 'g'))) >= 2;
delete from public.city_requests r where r.name ~ '[/\u200B-\u200F\u202A-\u202E\u2060-\u2069]';
alter table public.city_requests add constraint city_requests_name_visible
  check (name !~ '[/\u200B-\u200F\u202A-\u202E\u2060-\u2069]');
