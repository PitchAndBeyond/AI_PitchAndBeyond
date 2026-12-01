-- Confirmed partners and sponsors, shown on partners.html. Managed by admins in Admin → Partners.
-- Only rows an admin marks as confirmed are public: no unconfirmed partnerships, no placeholder logos.
-- Logos are uploaded to the public Storage bucket "partner-logos" (PNG/JPEG/WebP, max 1 MB; no SVG).

create table public.partners (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  category text not null check (category in
    ('venue_partner','event_sponsor','strategic_partner','community_partner','media_partner','in_kind_partner')),
  website_url text check (website_url ~ '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(/[^\s"''<>]*)?$' and char_length(website_url) <= 300),
  logo_path text check (logo_path ~ '^[a-z0-9-]{1,80}\.(png|jpg|jpeg|webp)$'),   -- object name in the partner-logos bucket
  description text check (char_length(description) <= 280),
  position int not null default 100,
  is_confirmed boolean not null default false,      -- only confirmed partners are shown on the website
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger partners_touch before update on public.partners for each row execute function public.touch_updated_at();
alter table public.partners enable row level security;
create policy partners_public_read on public.partners for select using (is_confirmed or public.is_admin());
revoke insert, update, delete on public.partners from anon, authenticated;

-- Create or update a partner (p_id null = new). Admin + MFA only; audited.
create or replace function public.admin_save_partner(p_id uuid, p_name text, p_category text, p_website_url text,
  p_logo_path text, p_description text, p_position int, p_confirmed boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_id is null then
    insert into public.partners(name, category, website_url, logo_path, description, position, is_confirmed)
    values (trim(p_name), p_category, nullif(trim(coalesce(p_website_url, '')), ''), nullif(p_logo_path, ''),
            nullif(trim(coalesce(p_description, '')), ''), coalesce(p_position, 100), coalesce(p_confirmed, false))
    returning id into pid;
  else
    update public.partners set name = trim(p_name), category = p_category, website_url = nullif(trim(coalesce(p_website_url, '')), ''),
      logo_path = nullif(p_logo_path, ''), description = nullif(trim(coalesce(p_description, '')), ''),
      position = coalesce(p_position, 100), is_confirmed = coalesce(p_confirmed, false)
    where id = p_id returning id into pid;
    if pid is null then raise exception 'Partner not found' using errcode = 'P0002'; end if;
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), case when p_id is null then 'partner_create' else 'partner_update' end, 'partners', pid::text,
          jsonb_build_object('name', trim(p_name), 'category', p_category, 'confirmed', coalesce(p_confirmed, false)));
  return pid;
end $$;

create or replace function public.admin_delete_partner(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare n text;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  delete from public.partners where id = p_id returning name into n;
  if n is null then raise exception 'Partner not found' using errcode = 'P0002'; end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'partner_delete', 'partners', p_id::text, jsonb_build_object('name', n));
end $$;

revoke all on function public.admin_save_partner(uuid,text,text,text,text,text,int,boolean), public.admin_delete_partner(uuid) from public, anon;
grant execute on function public.admin_save_partner(uuid,text,text,text,text,text,int,boolean), public.admin_delete_partner(uuid) to authenticated;

-- ---------- Logo storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('partner-logos', 'partner-logos', true, 1048576, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;
-- Anyone can view logos (public bucket); only admins with MFA can upload, replace or delete them.
-- (Storage's remove() also needs SELECT on the object.)
create policy partner_logos_admin_select on storage.objects for select to authenticated
  using (bucket_id = 'partner-logos' and public.is_admin());
create policy partner_logos_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'partner-logos' and public.is_admin());
create policy partner_logos_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'partner-logos' and public.is_admin()) with check (bucket_id = 'partner-logos' and public.is_admin());
create policy partner_logos_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'partner-logos' and public.is_admin());
