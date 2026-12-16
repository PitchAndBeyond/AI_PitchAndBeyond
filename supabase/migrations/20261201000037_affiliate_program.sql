-- Affiliate Program.
-- * Role: 'affiliate', granted and revoked only by super administrators (with the authenticator code) through
--   admin_assign_affiliate() / admin_revoke_affiliate(). Affiliates keep every other role and membership they have.
-- * Links: each link has its own random 10-character code (never a user id). ?ref=CODE on any page.
-- * Attribution: the browser asks the visitor first. Only with consent is a click token issued and kept in a
--   first-party cookie for 15 days. The click (time, link, affiliate) is recorded here, so the 15 days are measured
--   on the server and a forged or expired cookie attaches nothing. First click wins: the browser never replaces a
--   valid cookie. Checkout and the pitch application send the token; affiliate_attach() validates it server-side.
-- * Commissions: created by a trigger when a PAID ticket is issued (only the Stripe webhook issues paid tickets),
--   one per ticket (unique), at the rate in force at that moment (prospective rate changes). No commission on
--   complimentary tickets, unpaid or zero-amount payments, VIP subscriptions or self-referrals.
--   pending → available (event completed + hold period) → paid (payout recorded); reversed on refund, cancellation,
--   chargeback or an admin decision. A reversal after payment becomes a deduction from the next payout.
-- * Payouts are recorded by admins after paying outside the platform. No money moves through Stripe here.
--   stripe_transfer_id is reserved for a future Stripe Connect integration.
-- * Event finance: admin-only per-event report (revenue, affiliate revenue and commissions, Stripe fees, sales tax,
--   other expenses, net before partner shares). No partner profit shares are calculated (no agreements exist yet).
-- Affiliates never see buyers' names, emails or payment details.

-- ---------- 0. role, settings ----------
insert into public.roles (key, label, is_privileged) values ('affiliate', 'Affiliate', false) on conflict (key) do nothing;

insert into public.platform_settings (key, value, is_public) values
  ('affiliate_program', '{"ga_rate_cents":500,"presenter_rate_cents":1000,"attribution_days":15,"hold_days":30}', false)
on conflict (key) do nothing;
-- Key for hashing visitors' IP addresses (fraud review only; the IP itself is never stored).
insert into public.platform_settings (key, value, is_public)
select 'affiliate_ip_salt', to_jsonb(encode(gen_random_bytes(32), 'hex')), false
where not exists (select 1 from public.platform_settings where key = 'affiliate_ip_salt');

create or replace function public.affiliate_setting(p_key text, p_default int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (value ->> p_key)::int from public.platform_settings where key = 'affiliate_program'), p_default)
$$;

-- Super administrator with the authenticator code (is_admin() already requires it).
create or replace function public.is_super_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() and public.has_role('super_admin')
$$;

-- The role guard from migration 13, plus: only super administrators may grant, change or remove the affiliate role.
create or replace function public.guard_role_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare privileged text[] := array['admin','super_admin'];
begin
  if auth.uid() is null then return coalesce(new, old); end if;   -- service role / migrations / SQL editor
  if not public.is_admin() then raise exception 'Not authorized to change roles' using errcode = '42501'; end if;
  if (tg_op in ('UPDATE','DELETE') and old.role = any(privileged))
     or (tg_op in ('INSERT','UPDATE') and new.role = any(privileged)) then
    if not public.has_role('super_admin') then
      raise exception 'Only super administrators can manage administrator roles' using errcode = '42501';
    end if;
  end if;
  if ((tg_op in ('UPDATE','DELETE') and old.role = 'affiliate') or (tg_op in ('INSERT','UPDATE') and new.role = 'affiliate'))
     and not public.has_role('super_admin') then
    raise exception 'Only super administrators can manage affiliate roles' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'A role can''t be moved to another person. Remove it and grant a new one.' using errcode = '42501';
  end if;
  if old.role = 'super_admin' and (tg_op = 'DELETE' or new.role <> 'super_admin')
     and not exists (select 1 from public.user_roles where role = 'super_admin' and id <> old.id) then
    raise exception 'The last super administrator can''t be removed' using errcode = '42501';
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), tg_op, 'user_roles', coalesce(new.user_id, old.user_id)::text,
          jsonb_build_object('role', coalesce(new.role, old.role),
                             'old_role', case when tg_op <> 'INSERT' then old.role end,
                             'new_role', case when tg_op <> 'DELETE' then new.role end,
                             'event_id', coalesce(new.event_id, old.event_id)));
  return coalesce(new, old);
end $$;

-- ---------- 1. tables ----------
create table public.affiliates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,   -- kept (null) after account deletion: the ledger stays
  status text not null default 'active' check (status in ('active','suspended','deactivated')),
  status_reason text check (char_length(status_reason) <= 500),
  ga_rate_cents int check (ga_rate_cents between 0 and 100000),          -- null = the program default
  presenter_rate_cents int check (presenter_rate_cents between 0 and 100000),
  notify_transactions boolean not null default true,                     -- optional emails (commission earned / available)
  granted_by uuid references auth.users(id) on delete set null,
  activated_at timestamptz not null default now(),
  status_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger affiliates_touch before update on public.affiliates for each row execute function public.touch_updated_at();

create table public.affiliate_links (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  code text not null unique check (code ~ '^[A-Za-z0-9]{10}$'),
  kind text not null check (kind in ('site','event','city')),
  event_id uuid references public.events(id) on delete restrict,
  city_id uuid references public.cities(id) on delete restrict,
  campaign text check (campaign ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint link_target check ((kind = 'site' and event_id is null and city_id is null)
    or (kind = 'event' and event_id is not null and city_id is null) or (kind = 'city' and city_id is not null and event_id is null))
);
create unique index affiliate_links_unique on public.affiliate_links (affiliate_id, kind,
  coalesce(event_id, '00000000-0000-0000-0000-000000000000'), coalesce(city_id, '00000000-0000-0000-0000-000000000000'), coalesce(campaign, ''));

create table public.affiliate_clicks (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.affiliate_links(id) on delete restrict,
  affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  consented boolean not null,
  token text unique check (char_length(token) >= 32),   -- the cookie value; only with consent; cleared after expiry
  ip_hash text,                                          -- keyed hash, cleared after 30 days (fraud review only)
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index on public.affiliate_clicks (affiliate_id, created_at);
create index on public.affiliate_clicks (link_id);

alter table public.ticket_reservations add column affiliate_click_id uuid references public.affiliate_clicks(id) on delete set null;
alter table public.payments add column affiliate_click_id uuid references public.affiliate_clicks(id) on delete set null;
alter table public.payments add column tax_cents int check (tax_cents >= 0);   -- sales tax Stripe collected (event finance)
alter table public.startup_applications add column affiliate_click_id uuid references public.affiliate_clicks(id) on delete set null;

create table public.affiliate_payouts (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  amount_cents int not null check (amount_cents > 0),
  currency text not null default 'usd',
  paid_on date not null,
  reference text not null check (char_length(reference) between 1 and 120),   -- e.g. bank transfer or PayPal id
  notes text check (char_length(notes) <= 1000),                              -- internal: never shown to the affiliate
  method text not null default 'external' check (method in ('external','stripe_connect')),
  stripe_transfer_id text unique,                                             -- reserved for Stripe Connect
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (affiliate_id, reference)
);

create table public.affiliate_commissions (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  ticket_id uuid not null unique references public.tickets(id) on delete restrict,   -- one commission per ticket, ever
  payment_id uuid not null references public.payments(id) on delete restrict,
  event_id uuid not null references public.events(id) on delete restrict,
  link_id uuid not null references public.affiliate_links(id) on delete restrict,
  click_id uuid references public.affiliate_clicks(id) on delete set null,
  kind text not null check (kind in ('general','presenter')),
  amount_cents int not null check (amount_cents >= 0),
  currency text not null default 'usd',
  ticket_revenue_cents int not null check (ticket_revenue_cents >= 0),   -- what the buyer paid (tax-inclusive)
  status text not null default 'pending' check (status in ('pending','available','paid','reversed')),
  earned_at timestamptz not null default now(),
  available_at timestamptz,
  paid_at timestamptz,
  payout_id uuid references public.affiliate_payouts(id) on delete restrict,
  reversed_at timestamptz,
  reversal_reason text check (reversal_reason in ('refunded','event_cancelled','ticket_cancelled','chargeback','fraud','admin')),
  updated_at timestamptz not null default now()
);
create index on public.affiliate_commissions (affiliate_id, status);
create index on public.affiliate_commissions (event_id);
create trigger affiliate_commissions_touch before update on public.affiliate_commissions for each row execute function public.touch_updated_at();

-- Deductions (a paid commission later reversed) and manual corrections. Settled by the next payout.
create table public.affiliate_adjustments (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  commission_id uuid unique references public.affiliate_commissions(id) on delete restrict,
  amount_cents int not null check (amount_cents <> 0),
  reason text not null check (char_length(reason) between 1 and 200),
  payout_id uuid references public.affiliate_payouts(id) on delete restrict,   -- null = not settled yet
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Append-only audit trail of every money movement. entry_key makes repeated webhook deliveries harmless.
create table public.affiliate_ledger (
  id bigint generated always as identity primary key,
  affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  commission_id uuid references public.affiliate_commissions(id) on delete restrict,
  payout_id uuid references public.affiliate_payouts(id) on delete restrict,
  entry text not null check (entry in ('earned','available','reversed','reinstated','paid','deduction','payout')),
  amount_cents int not null,
  details jsonb not null default '{}',
  actor_id uuid references auth.users(id) on delete set null,
  entry_key text not null unique,
  created_at timestamptz not null default now()
);
create or replace function public.affiliate_ledger_append_only() returns trigger
language plpgsql set search_path = public as $$
begin raise exception 'The affiliate ledger is append-only' using errcode = '42501'; end $$;
create trigger affiliate_ledger_no_change before update or delete on public.affiliate_ledger
  for each row execute function public.affiliate_ledger_append_only();

create table public.affiliate_flags (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliates(id) on delete restrict,
  kind text not null check (kind in ('self_referral','inactive_affiliate','click_burst','chargeback','manual')),
  details jsonb not null default '{}',
  dedupe_key text not null unique,
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolution text check (char_length(resolution) <= 500),
  created_at timestamptz not null default now()
);

create table public.event_expenses (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete restrict,
  category text not null check (category in ('venue','catering','av_equipment','marketing','staff','travel','insurance','other')),
  description text not null check (char_length(description) between 1 and 200),
  amount_cents int not null check (amount_cents > 0),
  incurred_on date,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.event_expenses (event_id);

-- RLS: nothing is readable or writable through the API directly. Affiliates and admins use the functions below.
alter table public.affiliates enable row level security;
alter table public.affiliate_links enable row level security;
alter table public.affiliate_clicks enable row level security;
alter table public.affiliate_payouts enable row level security;
alter table public.affiliate_commissions enable row level security;
alter table public.affiliate_adjustments enable row level security;
alter table public.affiliate_ledger enable row level security;
alter table public.affiliate_flags enable row level security;
alter table public.event_expenses enable row level security;
create policy affiliates_admin_read on public.affiliates for select using (public.is_admin());
create policy affiliate_links_admin_read on public.affiliate_links for select using (public.is_admin());
create policy affiliate_payouts_admin_read on public.affiliate_payouts for select using (public.is_admin());
create policy affiliate_commissions_admin_read on public.affiliate_commissions for select using (public.is_admin());
create policy affiliate_adjustments_admin_read on public.affiliate_adjustments for select using (public.is_admin());
create policy affiliate_ledger_admin_read on public.affiliate_ledger for select using (public.is_admin());
create policy affiliate_flags_admin_read on public.affiliate_flags for select using (public.is_admin());
create policy event_expenses_admin_read on public.event_expenses for select using (public.is_admin());
-- affiliate_clicks: no policy (tokens are bearer values; admins see counts through functions).
revoke insert, update, delete on public.affiliates, public.affiliate_links, public.affiliate_clicks, public.affiliate_payouts,
  public.affiliate_commissions, public.affiliate_adjustments, public.affiliate_ledger, public.affiliate_flags,
  public.event_expenses from anon, authenticated;
revoke all on public.affiliate_clicks from anon, authenticated;

-- ---------- 2. helpers ----------
create or replace function public.new_affiliate_code() returns text
language plpgsql volatile set search_path = public, extensions as $$
declare alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; b bytea; c text; i int;
begin
  loop
    b := gen_random_bytes(10); c := '';
    for i in 0..9 loop c := c || substr(alphabet, 1 + (get_byte(b, i) % length(alphabet)), 1); end loop;
    exit when not exists (select 1 from public.affiliate_links where code = c);
  end loop;
  return c;
end $$;

create or replace function public.affiliate_flag(p_affiliate uuid, p_kind text, p_key text, p_details jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.affiliate_flags (affiliate_id, kind, dedupe_key, details) values (p_affiliate, p_kind, p_key, coalesce(p_details, '{}'))
  on conflict (dedupe_key) do nothing
$$;

create or replace function public.affiliate_ledger_add(p_affiliate uuid, p_entry text, p_amount int, p_key text,
  p_commission uuid default null, p_payout uuid default null, p_details jsonb default '{}') returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.affiliate_ledger (affiliate_id, commission_id, payout_id, entry, amount_cents, details, actor_id, entry_key)
  values (p_affiliate, p_commission, p_payout, p_entry, p_amount, coalesce(p_details, '{}'), auth.uid(), p_key)
  on conflict (entry_key) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Who the affiliate is, for emails (first name only).
create or replace function public.affiliate_email_target(p_affiliate uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('email', u.email, 'name', coalesce(nullif(trim(p.first_name), ''), 'there'))
  from public.affiliates a join auth.users u on u.id = a.user_id left join public.profiles p on p.id = a.user_id
  where a.id = p_affiliate
$$;

create or replace function public.affiliate_queue_email(p_affiliate uuid, p_key text, p_template text, p_payload jsonb,
  p_optional boolean default false) returns boolean
language plpgsql security definer set search_path = public as $$
declare t jsonb := public.affiliate_email_target(p_affiliate);
begin
  if t is null or coalesce(t->>'email', '') = '' then return false; end if;
  if p_optional and not (select notify_transactions from public.affiliates where id = p_affiliate) then return false; end if;
  return public.enqueue_email(p_key, t->>'email', p_template, jsonb_build_object('name', t->>'name') || coalesce(p_payload, '{}'));
end $$;

-- Balances (one definition used by the portal, the admin list and payouts).
create or replace function public.affiliate_balances(p_affiliate uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'pending_cents', coalesce((select sum(amount_cents) from public.affiliate_commissions where affiliate_id = p_affiliate and status = 'pending'), 0),
    'available_commissions_cents', coalesce((select sum(amount_cents) from public.affiliate_commissions where affiliate_id = p_affiliate and status = 'available'), 0),
    'unsettled_adjustments_cents', coalesce((select sum(amount_cents) from public.affiliate_adjustments where affiliate_id = p_affiliate and payout_id is null), 0),
    'paid_cents', coalesce((select sum(amount_cents) from public.affiliate_payouts where affiliate_id = p_affiliate), 0),
    'earned_cents', coalesce((select sum(amount_cents) from public.affiliate_commissions where affiliate_id = p_affiliate and status <> 'reversed'), 0))
  || jsonb_build_object('available_cents', greatest(0,
       coalesce((select sum(amount_cents) from public.affiliate_commissions where affiliate_id = p_affiliate and status = 'available'), 0)
     + coalesce((select sum(amount_cents) from public.affiliate_adjustments where affiliate_id = p_affiliate and payout_id is null), 0)))
$$;

-- ---------- 3. clicks and attribution (service role: Edge Functions only) ----------
-- Records one visit through a link. With consent, returns the token for the 15-day cookie.
-- The 15 days run from the consent (expires_at), measured on the server.
create or replace function public.affiliate_record_click(p_code text, p_consent boolean, p_ip text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare l record; tok text; exp timestamptz; h text; n int;
begin
  select k.*, a.status as affiliate_status into l from public.affiliate_links k join public.affiliates a on a.id = k.affiliate_id
   where k.code = p_code;
  if not found or not l.is_active or l.affiliate_status <> 'active' then return jsonb_build_object('ok', false); end if;
  exp := now() + make_interval(days => public.affiliate_setting('attribution_days', 15));
  h := case when coalesce(p_ip, '') not in ('', 'unknown') then encode(hmac(p_ip,
         (select value #>> '{}' from public.platform_settings where key = 'affiliate_ip_salt'), 'sha256'), 'hex') end;
  if p_consent then tok := public.new_ticket_token(); end if;
  -- The page counts the visit when the link opens, then asks for consent. Consent within 30 minutes upgrades that
  -- same visit (same link and connection) instead of counting it twice.
  if p_consent and h is not null then
    update public.affiliate_clicks set consented = true, token = tok, expires_at = exp
     where id = (select id from public.affiliate_clicks where link_id = l.id and ip_hash = h and not consented
                  and created_at > now() - interval '30 minutes' order by created_at desc limit 1);
  end if;
  if not p_consent or h is null or not found then
    insert into public.affiliate_clicks (link_id, affiliate_id, consented, token, ip_hash, expires_at)
    values (l.id, l.affiliate_id, coalesce(p_consent, false), tok, h, exp);
  end if;
  -- Many visits from one connection in a day: flag for review (counted, never blocked).
  if h is not null then
    select count(*) into n from public.affiliate_clicks where affiliate_id = l.affiliate_id and ip_hash = h and created_at > now() - interval '1 day';
    if n > 20 then
      perform public.affiliate_flag(l.affiliate_id, 'click_burst', 'click_burst:' || l.affiliate_id || ':' || current_date,
        jsonb_build_object('visits_from_one_connection_24h', n));
    end if;
  end if;
  return jsonb_build_object('ok', true, 'token', tok, 'expires_at', case when tok is not null then exp end);
end $$;

-- Validates a cookie token and links it to a checkout reservation or a pitch application.
-- Refused: unknown, expired (server time), inactive link/affiliate, or the affiliate's own purchase. Never overwrites.
create or replace function public.affiliate_attach(p_token text, p_user uuid, p_reservation uuid default null,
  p_application uuid default null) returns text
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if char_length(coalesce(p_token, '')) < 32 or (p_reservation is null) = (p_application is null) then return 'invalid'; end if;
  select k.id, k.affiliate_id, k.expires_at, l.is_active as link_active, a.status, a.user_id into c
    from public.affiliate_clicks k join public.affiliate_links l on l.id = k.link_id join public.affiliates a on a.id = k.affiliate_id
   where k.token = p_token;
  if not found then return 'invalid'; end if;
  if c.expires_at <= now() then return 'expired'; end if;
  if c.status <> 'active' or not c.link_active then return 'inactive'; end if;
  if p_user is not null and p_user = c.user_id then
    perform public.affiliate_flag(c.affiliate_id, 'self_referral', 'self_referral:attach:' || coalesce(p_reservation, p_application),
      jsonb_build_object('stage', 'checkout'));
    return 'self';
  end if;
  if p_reservation is not null then
    update public.ticket_reservations set affiliate_click_id = c.id
     where id = p_reservation and affiliate_click_id is null and status in ('held','awaiting_payment');
  else
    update public.startup_applications set affiliate_click_id = c.id where id = p_application and affiliate_click_id is null;
  end if;
  return case when found then 'attached' else 'unchanged' end;
end $$;

-- Every payment row inherits the attribution of its reservation, or of the pitch application (presenters, whose
-- application may have been submitted weeks before approval and payment).
create or replace function public.payments_copy_affiliate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.affiliate_click_id is null then
    new.affiliate_click_id := coalesce(
      (select affiliate_click_id from public.ticket_reservations where id = new.reservation_id),
      (select affiliate_click_id from public.startup_applications where id = new.startup_application_id));
  end if;
  return new;
end $$;
create trigger payments_copy_affiliate before insert on public.payments for each row execute function public.payments_copy_affiliate();

-- Sales tax for the event finance report (called by the webhook after confirm_checkout; repeat calls are harmless).
create or replace function public.record_payment_tax(p_session text, p_tax int) returns void
language sql security definer set search_path = public as $$
  update public.payments set tax_cents = greatest(coalesce(p_tax, 0), 0) where stripe_session_id = p_session
$$;

-- ---------- 4. commissions ----------
create or replace function public.affiliate_commission_payload(p_commission uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event_label', e.event_type || ': ' || e.theme, 'city', ci.name,
    'ticket_kind', case c.kind when 'presenter' then 'Presenter ticket' else 'General Admission' end,
    'amount_cents', c.amount_cents, 'currency', c.currency)
  from public.affiliate_commissions c join public.events e on e.id = c.event_id left join public.cities ci on ci.id = e.city_id
  where c.id = p_commission
$$;

-- A paid ticket was issued (only confirm_checkout(), called by the signed Stripe webhook, issues them).
create or replace function public.tickets_affiliate_commission() returns trigger
language plpgsql security definer set search_path = public as $$
declare pay record; k record; a record; started timestamptz; rate int; cid uuid; buyer text;
begin
  if new.source not in ('paid','presenter') or new.status <> 'valid' or new.payment_id is null then return new; end if;
  select * into pay from public.payments where id = new.payment_id;
  -- confirm_checkout() issues the ticket before it marks the payment paid, so only clearly unpaid states are excluded.
  if pay.affiliate_click_id is null or coalesce(pay.amount_total_cents, 0) <= 0
     or pay.status in ('failed','expired','refund_pending','refunded','partially_refunded') then return new; end if;
  select * into k from public.affiliate_clicks where id = pay.affiliate_click_id;
  select * into a from public.affiliates where id = k.affiliate_id for update;
  -- The purchase must have started inside the attribution window (checkout reservation, or the pitch application).
  started := case when pay.kind = 'presenter' then (select created_at from public.startup_applications where id = pay.startup_application_id)
                  else (select created_at from public.ticket_reservations where id = pay.reservation_id) end;
  if started is null or started > k.expires_at or started < k.created_at then return new; end if;
  if a.status <> 'active' then
    perform public.affiliate_flag(a.id, 'inactive_affiliate', 'inactive:' || new.id, jsonb_build_object('status', a.status, 'ticket_id', new.id));
    return new;
  end if;
  buyer := lower(coalesce(pay.email::text, new.email::text, ''));
  if a.user_id is not null and buyer <> '' and buyer = (select lower(email) from auth.users where id = a.user_id) then
    perform public.affiliate_flag(a.id, 'self_referral', 'self_referral:ticket:' || new.id, jsonb_build_object('ticket_id', new.id));
    return new;
  end if;
  rate := case when new.source = 'presenter'
               then coalesce(a.presenter_rate_cents, public.affiliate_setting('presenter_rate_cents', 1000))
               else coalesce(a.ga_rate_cents, public.affiliate_setting('ga_rate_cents', 500)) end;
  insert into public.affiliate_commissions (affiliate_id, ticket_id, payment_id, event_id, link_id, click_id, kind, amount_cents,
                                            currency, ticket_revenue_cents)
  values (a.id, new.id, pay.id, new.event_id, k.link_id, k.id, case when new.source = 'presenter' then 'presenter' else 'general' end,
          least(rate, pay.amount_total_cents), pay.currency, pay.amount_total_cents)
  on conflict (ticket_id) do nothing returning id into cid;
  if cid is null then return new; end if;
  perform public.affiliate_ledger_add(a.id, 'earned', least(rate, pay.amount_total_cents), 'earned:' || cid, cid);
  perform public.affiliate_queue_email(a.id, 'aff_earned:' || cid, 'affiliate_commission_earned',
    public.affiliate_commission_payload(cid), true);
  return new;
end $$;
create trigger tickets_affiliate_commission after insert on public.tickets
  for each row execute function public.tickets_affiliate_commission();

-- Reverse one commission. Already paid: the amount becomes a deduction from the next payout.
create or replace function public.affiliate_reverse(p_commission uuid, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  select * into c from public.affiliate_commissions where id = p_commission for update;
  if not found or c.status = 'reversed' then return false; end if;
  if c.status = 'paid' then
    insert into public.affiliate_adjustments (affiliate_id, commission_id, amount_cents, reason, created_by)
    values (c.affiliate_id, c.id, -c.amount_cents, 'Commission reversed after payout (' || p_reason || ')', auth.uid())
    on conflict (commission_id) do nothing;
    perform public.affiliate_ledger_add(c.affiliate_id, 'deduction', -c.amount_cents, 'deduction:' || c.id, c.id, null,
      jsonb_build_object('reason', p_reason));
  end if;
  update public.affiliate_commissions set status = 'reversed', reversed_at = now(), reversal_reason = p_reason where id = c.id;
  perform public.affiliate_ledger_add(c.affiliate_id, 'reversed', case when c.status = 'paid' then 0 else -c.amount_cents end,
    'reversed:' || c.id || ':' || (select count(*) from public.affiliate_ledger where commission_id = c.id and entry = 'reversed'), c.id, null, jsonb_build_object('reason', p_reason, 'from', c.status));
  return true;
end $$;

-- Refunded or cancelled ticket (refund webhook, event cancellation, admin cancellation): reverse its commission.
create or replace function public.tickets_affiliate_reversal() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if old.status = 'valid' and new.status in ('refunded','cancelled') then
    select id into cid from public.affiliate_commissions where ticket_id = new.id;
    if cid is not null then
      perform public.affiliate_reverse(cid, case when new.status = 'refunded' then 'refunded'
        when new.cancel_reason = 'event_cancelled' then 'event_cancelled' else 'ticket_cancelled' end);
    end if;
  end if;
  return new;
end $$;
create trigger tickets_affiliate_reversal after update of status on public.tickets
  for each row execute function public.tickets_affiliate_reversal();

-- A chargeback on a referred payment: reverse and flag for review (an admin may reinstate it if the dispute is won).
create or replace function public.disputes_affiliate_reversal() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if new.payment_id is null then return new; end if;
  for c in select id, affiliate_id from public.affiliate_commissions where payment_id = new.payment_id loop
    if public.affiliate_reverse(c.id, 'chargeback') then
      perform public.affiliate_flag(c.affiliate_id, 'chargeback', 'chargeback:' || new.stripe_dispute_id || ':' || c.id,
        jsonb_build_object('commission_id', c.id));
    end if;
  end loop;
  return new;
end $$;
create trigger disputes_affiliate_reversal after insert or update of payment_id on public.payment_disputes
  for each row execute function public.disputes_affiliate_reversal();

-- Scheduled (pg_cron, daily): pending → available once the event is completed and the hold period has passed;
-- one optional digest email per affiliate per day; privacy clean-up of old click data.
create or replace function public.affiliate_jobs() returns jsonb
language plpgsql security definer set search_path = public as $$
declare hold int := greatest(public.affiliate_setting('hold_days', 30), 0); n int := 0; aff uuid; ids uuid[]; total int; cnt int;
begin
  for aff in select distinct c.affiliate_id from public.affiliate_commissions c join public.events e on e.id = c.event_id
              where c.status = 'pending' and e.status = 'completed' and e.starts_at is not null
                and coalesce(e.ends_at, e.starts_at + interval '4 hours') + make_interval(days => hold) <= now()
  loop
    with moved as (
      update public.affiliate_commissions c set status = 'available', available_at = now()
       from public.events e
      where e.id = c.event_id and c.affiliate_id = aff and c.status = 'pending' and e.status = 'completed' and e.starts_at is not null
        and coalesce(e.ends_at, e.starts_at + interval '4 hours') + make_interval(days => hold) <= now()
      returning c.id, c.amount_cents)
    select array_agg(id), coalesce(sum(amount_cents), 0)::int, count(*)::int into ids, total, cnt from moved;
    if cnt = 0 then continue; end if;
    perform public.affiliate_ledger_add(aff, 'available', 0, 'available:' || x, x) from unnest(ids) x;
    perform public.affiliate_queue_email(aff, 'aff_available:' || aff || ':' || current_date,
      'affiliate_commissions_available', jsonb_build_object('count', cnt, 'amount_cents', total, 'currency', 'usd'), true);
    n := n + cnt;
  end loop;
  update public.affiliate_clicks set ip_hash = null where ip_hash is not null and created_at < now() - interval '30 days';
  update public.affiliate_clicks set token = null where token is not null and expires_at < now() - interval '1 day';
  return jsonb_build_object('made_available', n);
end $$;

-- ---------- 5. affiliate portal (signed-in affiliate, own data only) ----------
create or replace function public.my_affiliate_id(p_allow_inactive boolean default true) returns uuid
language sql stable security definer set search_path = public as $$
  select a.id from public.affiliates a
   where a.user_id = auth.uid() and (p_allow_inactive or a.status = 'active')
     and exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role = 'affiliate')
$$;

create or replace function public.my_affiliate() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('status', a.status, 'notify_transactions', a.notify_transactions,
    'ga_rate_cents', coalesce(a.ga_rate_cents, public.affiliate_setting('ga_rate_cents', 500)),
    'presenter_rate_cents', coalesce(a.presenter_rate_cents, public.affiliate_setting('presenter_rate_cents', 1000)),
    'attribution_days', public.affiliate_setting('attribution_days', 15), 'hold_days', public.affiliate_setting('hold_days', 30),
    'links', coalesce((select jsonb_agg(jsonb_build_object('code', l.code, 'kind', l.kind, 'campaign', l.campaign,
        'is_active', l.is_active, 'event_slug', e.slug, 'event_label', e.event_type || ': ' || e.theme, 'city_slug', ci.slug,
        'city', ci.name, 'created_at', l.created_at,
        'clicks', (select count(*) from public.affiliate_clicks k where k.link_id = l.id)) order by l.created_at)
      from public.affiliate_links l left join public.events e on e.id = l.event_id left join public.cities ci on ci.id = l.city_id
      where l.affiliate_id = a.id), '[]'::jsonb))
  from public.affiliates a where a.id = public.my_affiliate_id()
$$;

create or replace function public.affiliate_create_link(p_kind text, p_event_slug text default null, p_city_slug text default null,
  p_campaign text default null) returns text
language plpgsql security definer set search_path = public as $$
declare aid uuid := public.my_affiliate_id(false); ev uuid; ct uuid; camp text := nullif(lower(trim(coalesce(p_campaign, ''))), ''); c text;
begin
  if aid is null then raise exception 'Only active affiliates can create links' using errcode = '42501'; end if;
  if p_kind not in ('site','event','city') then raise exception 'Choose a link type' using errcode = '22023'; end if;
  if camp is not null and camp !~ '^[a-z0-9][a-z0-9_-]{0,39}$' then
    raise exception 'Campaign names use lowercase letters, numbers, - and _ (up to 40)' using errcode = '22023'; end if;
  if p_kind = 'event' then
    select id into ev from public.events where slug = p_event_slug and is_published and status not in ('completed','cancelled');
    if ev is null then raise exception 'Choose an upcoming event' using errcode = '22023'; end if;
  elsif p_kind = 'city' then
    select id into ct from public.cities where slug = p_city_slug and (is_active or show_on_roadmap);
    if ct is null then raise exception 'Choose a city' using errcode = '22023'; end if;
  end if;
  select code into c from public.affiliate_links where affiliate_id = aid and kind = p_kind and event_id is not distinct from ev
    and city_id is not distinct from ct and campaign is not distinct from camp;
  if c is not null then
    update public.affiliate_links set is_active = true where code = c;
    return c;
  end if;
  if (select count(*) from public.affiliate_links where affiliate_id = aid) >= 200 then
    raise exception 'You have reached the limit of 200 links' using errcode = '22023'; end if;
  insert into public.affiliate_links (affiliate_id, code, kind, event_id, city_id, campaign)
  values (aid, public.new_affiliate_code(), p_kind, ev, ct, camp) returning code into c;
  return c;
end $$;

create or replace function public.affiliate_set_link_active(p_code text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare aid uuid := public.my_affiliate_id(false);
begin
  if aid is null then raise exception 'Only active affiliates can change links' using errcode = '42501'; end if;
  update public.affiliate_links set is_active = coalesce(p_active, false) where code = p_code and affiliate_id = aid;
  if not found then raise exception 'Link not found' using errcode = '22023'; end if;
end $$;

create or replace function public.affiliate_set_notifications(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare aid uuid := public.my_affiliate_id();
begin
  if aid is null then raise exception 'Not an affiliate' using errcode = '42501'; end if;
  update public.affiliates set notify_transactions = coalesce(p_on, true) where id = aid;
end $$;

-- Dashboard numbers. Dates filter by click / purchase date; balances are always current.
create or replace function public.affiliate_portal_stats(p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare aid uuid := public.my_affiliate_id(); f timestamptz; t timestamptz; clicks int; sold int;
begin
  if aid is null then raise exception 'Not an affiliate' using errcode = '42501'; end if;
  f := coalesce(p_from, '2000-01-01')::timestamptz; t := (coalesce(p_to, current_date) + 1)::timestamptz;
  select count(*) into clicks from public.affiliate_clicks where affiliate_id = aid and created_at >= f and created_at < t;
  select count(*) into sold from public.affiliate_commissions where affiliate_id = aid and status <> 'reversed' and earned_at >= f and earned_at < t;
  return public.affiliate_balances(aid) || jsonb_build_object(
    'clicks', clicks, 'purchases', sold,
    'general_sold', (select count(*) from public.affiliate_commissions where affiliate_id = aid and status <> 'reversed' and kind = 'general' and earned_at >= f and earned_at < t),
    'presenter_sold', (select count(*) from public.affiliate_commissions where affiliate_id = aid and status <> 'reversed' and kind = 'presenter' and earned_at >= f and earned_at < t),
    'conversion_rate', case when clicks > 0 then round(sold::numeric * 100 / clicks, 1) end,
    'period_earned_cents', (select coalesce(sum(amount_cents), 0) from public.affiliate_commissions where affiliate_id = aid and status <> 'reversed' and earned_at >= f and earned_at < t),
    'by_event', coalesce((select jsonb_agg(x order by x->>'label') from (select jsonb_build_object('label', e.event_type || ': ' || e.theme,
        'tickets', count(*), 'earned_cents', sum(c.amount_cents)) x
      from public.affiliate_commissions c join public.events e on e.id = c.event_id
      where c.affiliate_id = aid and c.status <> 'reversed' and c.earned_at >= f and c.earned_at < t group by e.id, e.event_type, e.theme) s), '[]'),
    'by_city', coalesce((select jsonb_agg(x order by x->>'label') from (select jsonb_build_object('label', ci.name,
        'tickets', count(*), 'earned_cents', sum(c.amount_cents)) x
      from public.affiliate_commissions c join public.events e on e.id = c.event_id join public.cities ci on ci.id = e.city_id
      where c.affiliate_id = aid and c.status <> 'reversed' and c.earned_at >= f and c.earned_at < t group by ci.id, ci.name) s), '[]'),
    'by_campaign', coalesce((select jsonb_agg(x order by x->>'label') from (select jsonb_build_object('label', coalesce(l.campaign, '(no campaign)'),
        'tickets', count(*), 'earned_cents', sum(c.amount_cents)) x
      from public.affiliate_commissions c join public.affiliate_links l on l.id = c.link_id
      where c.affiliate_id = aid and c.status <> 'reversed' and c.earned_at >= f and c.earned_at < t group by l.campaign) s), '[]'));
end $$;

-- Transaction history: no buyer name, email, contact or payment details.
create or replace function public.affiliate_portal_transactions(p_from date default null, p_to date default null,
  p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare aid uuid := public.my_affiliate_id(); f timestamptz; t timestamptz;
begin
  if aid is null then raise exception 'Not an affiliate' using errcode = '42501'; end if;
  f := coalesce(p_from, '2000-01-01')::timestamptz; t := (coalesce(p_to, current_date) + 1)::timestamptz;
  return jsonb_build_object(
    'total', (select count(*) from public.affiliate_commissions where affiliate_id = aid and earned_at >= f and earned_at < t),
    'rows', coalesce((select jsonb_agg(r) from (
      select c.earned_at as purchased_at, e.event_type || ': ' || e.theme as event, ci.name as city,
             case c.kind when 'presenter' then 'Presenter ticket' else 'General Admission' end as ticket_type, 1 as quantity,
             c.amount_cents, c.currency, c.status, l.campaign
        from public.affiliate_commissions c join public.events e on e.id = c.event_id
        join public.cities ci on ci.id = e.city_id join public.affiliate_links l on l.id = c.link_id
       where c.affiliate_id = aid and c.earned_at >= f and c.earned_at < t
       order by c.earned_at desc limit least(greatest(coalesce(p_limit, 50), 1), 1000) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'));
end $$;

create or replace function public.affiliate_portal_payouts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare aid uuid := public.my_affiliate_id();
begin
  if aid is null then raise exception 'Not an affiliate' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('paid_on', paid_on, 'amount_cents', amount_cents, 'currency', currency,
    'reference', reference) order by paid_on desc, created_at desc) from public.affiliate_payouts where affiliate_id = aid), '[]');
end $$;

-- ---------- 6. administration ----------
create or replace function public.admin_affiliate_settings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return (select value from public.platform_settings where key = 'affiliate_program') || jsonb_build_object('can_edit', public.is_super_admin());
end $$;

-- Super administrators: program-wide rates and hold period. Applies to commissions earned from now on only.
create or replace function public.admin_set_affiliate_settings(p_ga_rate_cents int, p_presenter_rate_cents int, p_hold_days int) returns void
language plpgsql security definer set search_path = public as $$
declare old jsonb;
begin
  if not (public.is_admin() and public.is_super_admin()) then raise exception 'Only super administrators can change commission rates' using errcode = '42501'; end if;
  if p_ga_rate_cents not between 0 and 100000 or p_presenter_rate_cents not between 0 and 100000 or p_hold_days not between 0 and 365 then
    raise exception 'Rates must be $0–$1,000 and the hold period 0–365 days' using errcode = '22023'; end if;
  select value into old from public.platform_settings where key = 'affiliate_program';
  update public.platform_settings set value = value || jsonb_build_object('ga_rate_cents', p_ga_rate_cents,
    'presenter_rate_cents', p_presenter_rate_cents, 'hold_days', p_hold_days), updated_by = auth.uid(), updated_at = now()
  where key = 'affiliate_program';
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'affiliate_settings', 'platform_settings', 'affiliate_program', jsonb_build_object('old', old,
    'new', jsonb_build_object('ga_rate_cents', p_ga_rate_cents, 'presenter_rate_cents', p_presenter_rate_cents, 'hold_days', p_hold_days)));
end $$;

create or replace function public.admin_assign_affiliate(p_email text) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid; aid uuid; prev text;
begin
  if not (public.is_admin() and public.is_super_admin()) then raise exception 'Only super administrators can assign the affiliate role' using errcode = '42501'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(coalesce(p_email, '')));
  if uid is null then raise exception 'No account uses that email address. The person must sign up first.' using errcode = '22023'; end if;
  insert into public.user_roles (user_id, role, granted_by) select uid, 'affiliate', auth.uid()
  where not exists (select 1 from public.user_roles where user_id = uid and role = 'affiliate');
  select id, status into aid, prev from public.affiliates where user_id = uid;
  if aid is null then
    insert into public.affiliates (user_id, granted_by) values (uid, auth.uid()) returning id into aid;
  else
    update public.affiliates set status = 'active', status_reason = null, status_changed_at = now(), activated_at = now(), granted_by = auth.uid()
     where id = aid;
  end if;
  if not exists (select 1 from public.affiliate_links where affiliate_id = aid and kind = 'site' and campaign is null) then
    insert into public.affiliate_links (affiliate_id, code, kind) values (aid, public.new_affiliate_code(), 'site');
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'affiliate_assigned', 'affiliates', aid::text, jsonb_build_object('previous_status', prev));
  perform public.affiliate_queue_email(aid, 'aff_activated:' || aid || ':' || extract(epoch from now())::bigint, 'affiliate_activated',
    jsonb_build_object('ga_rate_cents', public.affiliate_setting('ga_rate_cents', 500),
      'presenter_rate_cents', public.affiliate_setting('presenter_rate_cents', 1000)));
  return aid;
end $$;

-- Removes the role (portal access ends). Earned commissions stay in the ledger and can still be paid out.
create or replace function public.admin_revoke_affiliate(p_affiliate uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a record;
begin
  if not (public.is_admin() and public.is_super_admin()) then raise exception 'Only super administrators can revoke the affiliate role' using errcode = '42501'; end if;
  select * into a from public.affiliates where id = p_affiliate for update;
  if not found then raise exception 'Affiliate not found' using errcode = '22023'; end if;
  delete from public.user_roles where user_id = a.user_id and role = 'affiliate';
  update public.affiliates set status = 'deactivated', status_reason = left(p_reason, 500), status_changed_at = now() where id = a.id;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'affiliate_revoked', 'affiliates', a.id::text, jsonb_build_object('reason', left(p_reason, 500), 'from', a.status));
  perform public.affiliate_queue_email(a.id, 'aff_status:' || a.id || ':deactivated:' || extract(epoch from now())::bigint,
    'affiliate_status_changed', jsonb_build_object('status', 'deactivated'));
end $$;

create or replace function public.admin_set_affiliate_status(p_affiliate uuid, p_status text, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a record;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_status not in ('active','suspended','deactivated') then raise exception 'Unknown status' using errcode = '22023'; end if;
  select * into a from public.affiliates where id = p_affiliate for update;
  if not found then raise exception 'Affiliate not found' using errcode = '22023'; end if;
  if a.status = p_status then return; end if;
  if p_status = 'active' and not exists (select 1 from public.user_roles where user_id = a.user_id and role = 'affiliate') then
    raise exception 'This person no longer has the affiliate role. A super administrator must assign it again.' using errcode = '22023'; end if;
  update public.affiliates set status = p_status, status_reason = left(p_reason, 500), status_changed_at = now() where id = a.id;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'affiliate_status', 'affiliates', a.id::text, jsonb_build_object('from', a.status, 'to', p_status, 'reason', left(p_reason, 500)));
  perform public.affiliate_queue_email(a.id, 'aff_status:' || a.id || ':' || p_status || ':' || extract(epoch from now())::bigint,
    case when p_status = 'active' then 'affiliate_activated' else 'affiliate_status_changed' end,
    jsonb_build_object('status', p_status, 'ga_rate_cents', coalesce(a.ga_rate_cents, public.affiliate_setting('ga_rate_cents', 500)),
      'presenter_rate_cents', coalesce(a.presenter_rate_cents, public.affiliate_setting('presenter_rate_cents', 1000))));
end $$;

-- Super administrators: per-affiliate rates (null = program default). Prospective only.
create or replace function public.admin_set_affiliate_rates(p_affiliate uuid, p_ga_rate_cents int, p_presenter_rate_cents int) returns void
language plpgsql security definer set search_path = public as $$
declare a record;
begin
  if not (public.is_admin() and public.is_super_admin()) then raise exception 'Only super administrators can change commission rates' using errcode = '42501'; end if;
  if coalesce(p_ga_rate_cents, 0) not between 0 and 100000 or coalesce(p_presenter_rate_cents, 0) not between 0 and 100000 then
    raise exception 'Rates must be $0–$1,000' using errcode = '22023'; end if;
  select * into a from public.affiliates where id = p_affiliate for update;
  if not found then raise exception 'Affiliate not found' using errcode = '22023'; end if;
  update public.affiliates set ga_rate_cents = p_ga_rate_cents, presenter_rate_cents = p_presenter_rate_cents where id = a.id;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'affiliate_rates', 'affiliates', a.id::text, jsonb_build_object(
    'old', jsonb_build_object('ga', a.ga_rate_cents, 'presenter', a.presenter_rate_cents),
    'new', jsonb_build_object('ga', p_ga_rate_cents, 'presenter', p_presenter_rate_cents)));
end $$;

create or replace function public.admin_affiliates() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x->>'name') from (
    select jsonb_build_object('id', a.id, 'email', u.email, 'name', nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
      'status', a.status, 'status_reason', a.status_reason, 'has_role', exists (select 1 from public.user_roles r where r.user_id = a.user_id and r.role = 'affiliate'),
      'ga_rate_cents', a.ga_rate_cents, 'presenter_rate_cents', a.presenter_rate_cents, 'activated_at', a.activated_at,
      'clicks', (select count(*) from public.affiliate_clicks k where k.affiliate_id = a.id),
      'tickets', (select count(*) from public.affiliate_commissions c where c.affiliate_id = a.id and c.status <> 'reversed'),
      'revenue_cents', (select coalesce(sum(c.ticket_revenue_cents), 0) from public.affiliate_commissions c where c.affiliate_id = a.id and c.status <> 'reversed'),
      'open_flags', (select count(*) from public.affiliate_flags f where f.affiliate_id = a.id and f.resolved_at is null)) || public.affiliate_balances(a.id) x
    from public.affiliates a left join auth.users u on u.id = a.user_id left join public.profiles p on p.id = a.user_id) s), '[]');
end $$;

create or replace function public.admin_affiliate_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'affiliates_active', (select count(*) from public.affiliates where status = 'active'),
    'revenue_cents', (select coalesce(sum(ticket_revenue_cents), 0) from public.affiliate_commissions where status <> 'reversed'),
    'commission_cents', (select coalesce(sum(amount_cents), 0) from public.affiliate_commissions where status <> 'reversed'),
    'pending_cents', (select coalesce(sum(amount_cents), 0) from public.affiliate_commissions where status = 'pending'),
    'available_cents', (select coalesce(sum(greatest(0, (public.affiliate_balances(id) ->> 'available_cents')::int)), 0) from public.affiliates),
    'paid_cents', (select coalesce(sum(amount_cents), 0) from public.affiliate_payouts),
    'clicks_30d', (select count(*) from public.affiliate_clicks where created_at > now() - interval '30 days'),
    'open_flags', (select count(*) from public.affiliate_flags where resolved_at is null))
  || jsonb_build_object('outstanding_cents',
    (select coalesce(sum(amount_cents), 0) from public.affiliate_commissions where status = 'pending')
    + (select coalesce(sum(greatest(0, (public.affiliate_balances(id) ->> 'available_cents')::int)), 0) from public.affiliates));
end $$;

create or replace function public.admin_affiliate_links(p_affiliate uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('code', l.code, 'kind', l.kind, 'campaign', l.campaign, 'is_active', l.is_active,
      'event_slug', e.slug, 'event_label', e.event_type || ': ' || e.theme, 'city', ci.name, 'city_slug', ci.slug, 'created_at', l.created_at,
      'clicks', (select count(*) from public.affiliate_clicks k where k.link_id = l.id),
      'tickets', (select count(*) from public.affiliate_commissions c where c.link_id = l.id and c.status <> 'reversed')) order by l.created_at)
    from public.affiliate_links l left join public.events e on e.id = l.event_id left join public.cities ci on ci.id = l.city_id
    where l.affiliate_id = p_affiliate), '[]');
end $$;

-- Referred transactions for review. Admins already see payments; the buyer's email is not needed here and isn't returned.
create or replace function public.admin_affiliate_commissions(p_affiliate uuid default null, p_status text default null,
  p_from date default null, p_to date default null, p_limit int default 100, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f timestamptz := coalesce(p_from, '2000-01-01')::timestamptz; t timestamptz := (coalesce(p_to, current_date) + 1)::timestamptz;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'total', (select count(*) from public.affiliate_commissions c where (p_affiliate is null or c.affiliate_id = p_affiliate)
       and (p_status is null or c.status = p_status) and c.earned_at >= f and c.earned_at < t),
    'rows', coalesce((select jsonb_agg(r) from (
      select c.id, c.affiliate_id, u.email as affiliate_email, c.earned_at, e.event_type || ': ' || e.theme as event, ci.name as city,
             c.kind, c.amount_cents, c.ticket_revenue_cents, c.currency, c.status, c.reversal_reason, c.available_at, c.paid_at,
             l.campaign, l.code as link_code, c.payment_id, c.ticket_id, pay.stripe_payment_intent_id
        from public.affiliate_commissions c join public.events e on e.id = c.event_id join public.cities ci on ci.id = e.city_id
        join public.affiliate_links l on l.id = c.link_id join public.payments pay on pay.id = c.payment_id
        join public.affiliates a on a.id = c.affiliate_id left join auth.users u on u.id = a.user_id
       where (p_affiliate is null or c.affiliate_id = p_affiliate) and (p_status is null or c.status = p_status)
         and c.earned_at >= f and c.earned_at < t
       order by c.earned_at desc limit least(greatest(coalesce(p_limit, 100), 1), 2000) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'));
end $$;

-- Reverse (refund handled outside Stripe, fraud) or reinstate (e.g. a chargeback the business won).
create or replace function public.admin_update_commission(p_commission uuid, p_action text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason' using errcode = '22023'; end if;
  select * into c from public.affiliate_commissions where id = p_commission for update;
  if not found then raise exception 'Commission not found' using errcode = '22023'; end if;
  if p_action = 'reverse' then
    if c.status = 'reversed' then raise exception 'Already reversed' using errcode = '22023'; end if;
    perform public.affiliate_reverse(c.id, case when p_reason ilike '%fraud%' then 'fraud' else 'admin' end);
  elsif p_action = 'reinstate' then
    if c.status <> 'reversed' then raise exception 'Only reversed commissions can be reinstated' using errcode = '22023'; end if;
    if c.payout_id is not null then raise exception 'This commission was already paid out once; record a correction instead' using errcode = '22023'; end if;
    if not exists (select 1 from public.tickets t join public.payments p on p.id = t.payment_id
                    where t.id = c.ticket_id and t.status = 'valid' and p.status = 'paid') then
      raise exception 'The ticket is no longer valid or was refunded' using errcode = '22023'; end if;
    update public.affiliate_commissions set status = 'pending', reversed_at = null, reversal_reason = null where id = c.id;
    perform public.affiliate_ledger_add(c.affiliate_id, 'reinstated', c.amount_cents, 'reinstated:' || c.id || ':' || extract(epoch from clock_timestamp()),
      c.id, null, jsonb_build_object('reason', left(p_reason, 300)));
  else
    raise exception 'Unknown action' using errcode = '22023';
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'affiliate_commission_' || p_action, 'affiliate_commissions', c.id::text, jsonb_build_object('reason', left(p_reason, 300), 'from', c.status));
end $$;

-- Record a payout made outside the platform. It pays the whole available balance (available commissions plus any
-- unsettled deductions). p_expected_cents must equal that balance, so a stale page can't record a second payout.
create or replace function public.admin_record_payout(p_affiliate uuid, p_expected_cents int, p_paid_on date, p_reference text,
  p_notes text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare a record; bal int; pid uuid; ref text := trim(coalesce(p_reference, ''));
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into a from public.affiliates where id = p_affiliate for update;   -- serializes payouts per affiliate
  if not found then raise exception 'Affiliate not found' using errcode = '22023'; end if;
  if ref = '' then raise exception 'Enter the payment reference' using errcode = '22023'; end if;
  if p_paid_on is null or p_paid_on > current_date + 1 then raise exception 'Enter the date the payment was made' using errcode = '22023'; end if;
  bal := (public.affiliate_balances(a.id) ->> 'available_cents')::int;
  if bal <= 0 then raise exception 'Nothing is available to pay' using errcode = '22023'; end if;
  if p_expected_cents is distinct from bal then
    raise exception 'The available balance changed. Reload the page and check the amount.' using errcode = '40001'; end if;
  if exists (select 1 from public.affiliate_payouts where affiliate_id = a.id and lower(reference) = lower(ref)) then
    raise exception 'A payout with this reference is already recorded' using errcode = '23505'; end if;
  insert into public.affiliate_payouts (affiliate_id, amount_cents, paid_on, reference, notes, recorded_by)
  values (a.id, bal, p_paid_on, left(ref, 120), left(p_notes, 1000), auth.uid()) returning id into pid;
  update public.affiliate_commissions set status = 'paid', paid_at = now(), payout_id = pid where affiliate_id = a.id and status = 'available';
  update public.affiliate_adjustments set payout_id = pid where affiliate_id = a.id and payout_id is null;
  perform public.affiliate_ledger_add(a.id, 'payout', -bal, 'payout:' || pid, null, pid, jsonb_build_object('reference', left(ref, 120)));
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'affiliate_payout', 'affiliate_payouts', pid::text, jsonb_build_object('affiliate_id', a.id, 'amount_cents', bal));
  perform public.affiliate_queue_email(a.id, 'aff_payout:' || pid, 'affiliate_payout_recorded',
    jsonb_build_object('amount_cents', bal, 'currency', 'usd', 'paid_on', to_char(p_paid_on, 'FMMonth FMDD, YYYY'), 'reference', left(ref, 120)));
  return pid;
end $$;

create or replace function public.admin_affiliate_payouts(p_affiliate uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'affiliate_id', p.affiliate_id, 'affiliate_email', u.email,
      'amount_cents', p.amount_cents, 'paid_on', p.paid_on, 'reference', p.reference, 'notes', p.notes, 'created_at', p.created_at) order by p.paid_on desc, p.created_at desc)
    from public.affiliate_payouts p join public.affiliates a on a.id = p.affiliate_id left join auth.users u on u.id = a.user_id
    where p_affiliate is null or p.affiliate_id = p_affiliate), '[]');
end $$;

create or replace function public.admin_affiliate_flags(p_open_only boolean default true) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'affiliate_id', f.affiliate_id, 'affiliate_email', u.email,
      'kind', f.kind, 'details', f.details, 'created_at', f.created_at, 'resolved_at', f.resolved_at, 'resolution', f.resolution) order by f.created_at desc)
    from public.affiliate_flags f join public.affiliates a on a.id = f.affiliate_id left join auth.users u on u.id = a.user_id
    where not coalesce(p_open_only, true) or f.resolved_at is null), '[]');
end $$;

create or replace function public.admin_resolve_affiliate_flag(p_flag uuid, p_resolution text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  update public.affiliate_flags set resolved_at = now(), resolved_by = auth.uid(), resolution = left(trim(coalesce(p_resolution, '')), 500)
   where id = p_flag and resolved_at is null;
  if not found then raise exception 'Flag not found or already resolved' using errcode = '22023'; end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'affiliate_flag_resolved', 'affiliate_flags', p_flag::text, jsonb_build_object('resolution', left(p_resolution, 500)));
end $$;

-- ---------- 7. event finance (admins) ----------
create or replace function public.admin_event_finance(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare gross int; refunded int; tax int; tax_unknown int; fees int; fees_unknown int; aff_rev int; aff_com int; other int; tickets int;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select coalesce(sum(amount_total_cents), 0), coalesce(sum(least(refunded_cents, coalesce(amount_total_cents, 0))), 0),
         -- tax still kept after refunds, in proportion to what wasn't refunded
         coalesce(sum(case when amount_total_cents > 0 and tax_cents is not null
           then round(tax_cents::numeric * greatest(amount_total_cents - refunded_cents, 0) / amount_total_cents) else 0 end), 0)::int,
         count(*) filter (where tax_cents is null and amount_total_cents > 0),
         coalesce(sum(fee_cents), 0), count(*) filter (where fee_cents is null and amount_total_cents > 0)
    into gross, refunded, tax, tax_unknown, fees, fees_unknown
    from public.payments where event_id = p_event and status in ('paid','partially_refunded','refunded');
  select count(*) into tickets from public.tickets where event_id = p_event and status = 'valid' and source in ('paid','presenter');
  select coalesce(sum(c.ticket_revenue_cents), 0), coalesce(sum(c.amount_cents), 0) into aff_rev, aff_com
    from public.affiliate_commissions c where c.event_id = p_event and c.status <> 'reversed';
  select coalesce(sum(amount_cents), 0) into other from public.event_expenses where event_id = p_event;
  return jsonb_build_object(
    'paid_tickets', tickets,
    'gross_collected_cents', gross, 'refunded_cents', refunded, 'sales_tax_cents', tax, 'payments_without_tax_record', tax_unknown,
    'ticket_revenue_cents', gross - refunded - tax,
    'affiliate_revenue_cents', aff_rev, 'affiliate_commission_cents', aff_com,
    'stripe_fees_cents', fees, 'payments_without_fee_record', fees_unknown,
    'other_expenses_cents', other,
    'net_before_partner_shares_cents', gross - refunded - tax - fees - aff_com - other,
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'category', category, 'description', description,
        'amount_cents', amount_cents, 'incurred_on', incurred_on) order by incurred_on nulls last, created_at)
      from public.event_expenses where event_id = p_event), '[]'));
end $$;

create or replace function public.admin_add_event_expense(p_event uuid, p_category text, p_description text, p_amount_cents int,
  p_incurred_on date default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare xid uuid;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not exists (select 1 from public.events where id = p_event) then raise exception 'Event not found' using errcode = '22023'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > 100000000 then raise exception 'Enter an amount' using errcode = '22023'; end if;
  insert into public.event_expenses (event_id, category, description, amount_cents, incurred_on, created_by)
  values (p_event, p_category, left(trim(p_description), 200), p_amount_cents, p_incurred_on, auth.uid()) returning id into xid;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'event_expense_added', 'event_expenses', xid::text, jsonb_build_object('event_id', p_event, 'amount_cents', p_amount_cents, 'category', p_category));
  return xid;
end $$;

create or replace function public.admin_delete_event_expense(p_expense uuid) returns void
language plpgsql security definer set search_path = public as $$
declare x record;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  delete from public.event_expenses where id = p_expense returning * into x;
  if x.id is null then raise exception 'Expense not found' using errcode = '22023'; end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'event_expense_deleted', 'event_expenses', x.id::text, jsonb_build_object('event_id', x.event_id, 'amount_cents', x.amount_cents,
    'category', x.category, 'description', x.description));
end $$;

-- ---------- 8. email templates ----------
alter table public.email_outbox drop constraint email_outbox_template_check;
alter table public.email_outbox add constraint email_outbox_template_check check (template in
  ('waitlist_confirmation','startup_application_received','investor_interest_received','partner_inquiry_received',
   'ticket_confirmation','complimentary_ticket','event_reminder','late_payment_refund','ticket_cancelled',
   'presenter_payment_link','presenter_payment_reminder','waitlist_tickets_on_sale',
   'vip_welcome','vip_promo_reminder','vip_subscription_confirmed','vip_membership_expired','vip_cancellation_confirmed',
   'vip_payment_failed','vip_member_warning',
   'city_partner_application_received','city_partner_application_admin',
   'ops_alert',
   'contact_message_received','team_new_submission',
   'affiliate_activated','affiliate_commission_earned','affiliate_commissions_available','affiliate_payout_recorded',
   'affiliate_status_changed'));

-- ---------- 9. privileges ----------
-- Internal helpers and triggers: nobody calls them through the API.
revoke all on function public.affiliate_setting(text,int), public.new_affiliate_code(), public.affiliate_flag(uuid,text,text,jsonb),
  public.affiliate_ledger_add(uuid,text,int,text,uuid,uuid,jsonb), public.affiliate_email_target(uuid),
  public.affiliate_queue_email(uuid,text,text,jsonb,boolean), public.affiliate_balances(uuid), public.affiliate_reverse(uuid,text),
  public.affiliate_commission_payload(uuid), public.affiliate_jobs(), public.affiliate_record_click(text,boolean,text),
  public.affiliate_attach(text,uuid,uuid,uuid), public.record_payment_tax(text,int), public.my_affiliate_id(boolean),
  public.payments_copy_affiliate(), public.tickets_affiliate_commission(), public.tickets_affiliate_reversal(),
  public.disputes_affiliate_reversal(), public.affiliate_ledger_append_only()
  from public, anon, authenticated;
grant execute on function public.affiliate_record_click(text,boolean,text), public.affiliate_attach(text,uuid,uuid,uuid),
  public.record_payment_tax(text,int), public.affiliate_jobs() to service_role;
-- Signed-in callers: each function checks the caller itself.
revoke all on function public.is_super_admin(), public.my_affiliate(), public.affiliate_create_link(text,text,text,text),
  public.affiliate_set_link_active(text,boolean), public.affiliate_set_notifications(boolean), public.affiliate_portal_stats(date,date),
  public.affiliate_portal_transactions(date,date,int,int), public.affiliate_portal_payouts(),
  public.admin_affiliate_settings(), public.admin_set_affiliate_settings(int,int,int), public.admin_assign_affiliate(text),
  public.admin_revoke_affiliate(uuid,text), public.admin_set_affiliate_status(uuid,text,text), public.admin_set_affiliate_rates(uuid,int,int),
  public.admin_affiliates(), public.admin_affiliate_overview(), public.admin_affiliate_links(uuid),
  public.admin_affiliate_commissions(uuid,text,date,date,int,int), public.admin_update_commission(uuid,text,text),
  public.admin_record_payout(uuid,int,date,text,text), public.admin_affiliate_payouts(uuid), public.admin_affiliate_flags(boolean),
  public.admin_resolve_affiliate_flag(uuid,text), public.admin_event_finance(uuid),
  public.admin_add_event_expense(uuid,text,text,int,date), public.admin_delete_event_expense(uuid)
  from public, anon;
grant execute on function public.is_super_admin(), public.my_affiliate(), public.affiliate_create_link(text,text,text,text),
  public.affiliate_set_link_active(text,boolean), public.affiliate_set_notifications(boolean), public.affiliate_portal_stats(date,date),
  public.affiliate_portal_transactions(date,date,int,int), public.affiliate_portal_payouts(),
  public.admin_affiliate_settings(), public.admin_set_affiliate_settings(int,int,int), public.admin_assign_affiliate(text),
  public.admin_revoke_affiliate(uuid,text), public.admin_set_affiliate_status(uuid,text,text), public.admin_set_affiliate_rates(uuid,int,int),
  public.admin_affiliates(), public.admin_affiliate_overview(), public.admin_affiliate_links(uuid),
  public.admin_affiliate_commissions(uuid,text,date,date,int,int), public.admin_update_commission(uuid,text,text),
  public.admin_record_payout(uuid,int,date,text,text), public.admin_affiliate_payouts(uuid), public.admin_affiliate_flags(boolean),
  public.admin_resolve_affiliate_flag(uuid,text), public.admin_event_finance(uuid),
  public.admin_add_event_expense(uuid,text,text,int,date), public.admin_delete_event_expense(uuid)
  to authenticated;
