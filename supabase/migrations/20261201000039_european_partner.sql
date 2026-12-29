-- European Managing Partner: admin-assigned partner role, manual location access, per-partner data permissions,
-- super-admin costs approved by the partner, partner-secured sponsorships, and 50/50 payouts.
--
-- * Role: 'european_partner' (roles catalogue). It lives in partner_assignments, never in user_roles, with start and
--   end dates and a revocation time. Whether it is active is COMPUTED from those (partner_state()), never stored.
--   The same tables take a future 'city_partner' role: widen the role_key check, nothing else.
-- * Access: a partner sees ONLY events whose city an admin assigned to them (partner_locations), plus events an admin
--   granted one by one, minus events an admin excluded (partner_event_overrides). No access by country or region.
--   Every partner function recomputes this on each call, so removing a location or revoking takes effect at once.
-- * Data permissions: one flag per data group (partner_permissions), all OFF until an admin turns them on.
--   partner_dashboard() leaves out the keys of every group that is off (partner_mask()). Partners never read the
--   tables: RLS lets admins (assignments, locations, permissions) or super admins (money) read them, nobody writes.
-- * Privileged MFA: partner functions need the authenticator code (has_mfa()), like admins.
-- * Costs: only super administrators submit, edit or delete them (is_admin() + super_admin role).
--   Shared: draft → pending → approved | rejected (reason). Individual: 'recorded', no approval, never in the split.
--   Only the assigned partner with the 'cost_approvals' permission decides, and never on a cost they submitted.
--   Editing an approved cost sends it back to pending; every version is kept (partner_cost_versions + audit_logs).
-- * Sponsorships: only financial sponsorships the partner secured, entered by super admins. They add to the event's
--   (or the partner's regional) distributable profit. HQ's own and refreshment sponsorships are not recorded.
-- * Figures (partner_event_figures(), integer cents, the event's own currency):
--     revenue      = ticket + presenter payments − refunds − chargebacks (open or lost disputes). No VIP payments.
--     fees         = actual Stripe fee per payment (balance transaction), plus dispute fees, converted from the
--                    settlement currency with the exchange rate Stripe recorded on that payment.
--     VAT          = revenue × rate ÷ (1 + rate), rate = events.vat_rate_bp (basis points).
--     profit       = revenue − fees − VAT − approved shared costs + partner sponsorships (negative = shared loss).
--     partner half = profit ÷ 2 truncated toward zero; HQ gets the rest.
--   ROUNDING RULE (the only one): converted fees and VAT round half up to the cent (each payment's fee; VAT on the
--   event total). Every payout line gives the partner its amount ÷ 2 truncated toward zero, and HQ keeps the odd cent.
-- * Payouts (super admin): one per event, due 14 days after it. A payout freezes its lines. Anything that changes
--   later (late refund, chargeback, fee, VAT rate, a cost approved, edited or no longer approved, a sponsorship) is a
--   separate adjustment line on the partner's next payout in the same currency. A negative payout (the partner's
--   half of a loss) is carried into the next one. Payouts are paid outside the website; nothing moves through Stripe.
-- * Partners never receive attendee names, emails or phones, VIP data, or another partner's rows.

-- ---------- 1. role ----------
insert into public.roles (key, label, is_privileged) values ('european_partner', 'European Managing Partner', true)
on conflict (key) do nothing;

-- The role guard from migration 37, plus: partner roles are managed only through partner assignments.
create or replace function public.guard_role_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare privileged text[] := array['admin','super_admin'];
begin
  if coalesce(new.role, old.role) in ('european_partner','city_partner') or (tg_op = 'UPDATE' and new.role in ('european_partner','city_partner')) then
    raise exception 'Partner roles are assigned in Admin → Managing partners.' using errcode = '42501';
  end if;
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

-- ---------- 2. columns on existing tables ----------
-- Event currency (ticket prices and all partner figures) and VAT rate in basis points (1900 = 19%). NULL = not set:
-- no partner payout until a super administrator sets it. The country is the event city's country_code.
alter table public.events
  add column currency text not null default 'usd' check (currency ~ '^[a-z]{3}$'),
  add column vat_rate_bp int check (vat_rate_bp between 0 and 5000);

-- The Stripe fee is in the account's settlement currency (USD). fee_exchange_rate is the balance transaction's
-- exchange_rate (charge currency → settlement currency); NULL when no conversion happened.
alter table public.payments
  add column fee_currency text check (fee_currency ~ '^[a-z]{3}$'),
  add column fee_exchange_rate numeric(20,10) check (fee_exchange_rate > 0);
alter table public.payment_disputes
  add column fee_cents int,
  add column fee_currency text check (fee_currency ~ '^[a-z]{3}$'),
  add column fee_exchange_rate numeric(20,10) check (fee_exchange_rate > 0);

-- Currency and VAT rate decide partner figures: only super administrators change them (with an audit entry),
-- and the currency is fixed once a payment exists.
create or replace function public.events_guard_finance() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.currency, new.vat_rate_bp) is not distinct from (old.currency, old.vat_rate_bp) then return new; end if;
  if auth.uid() is not null and not (public.is_admin() and public.has_role('super_admin')) then
    raise exception 'Only super administrators can change an event''s currency or VAT rate' using errcode = '42501';
  end if;
  if new.currency is distinct from old.currency and exists (select 1 from public.payments
       where event_id = new.id and status not in ('expired','failed')) then
    raise exception 'The currency can''t change after a ticket payment exists' using errcode = '22023';
  end if;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'event_finance_settings', 'events', new.id::text,
          jsonb_build_object('before', jsonb_build_object('currency', old.currency, 'vat_rate_bp', old.vat_rate_bp),
                             'after', jsonb_build_object('currency', new.currency, 'vat_rate_bp', new.vat_rate_bp)));
  return new;
end $$;
create trigger events_guard_finance before update on public.events for each row execute function public.events_guard_finance();

-- ---------- 3. tables ----------
create table public.partner_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,   -- kept (null) after account deletion: payouts stay
  role_key text not null references public.roles(key) check (role_key in ('european_partner')),
  starts_on date not null,
  ends_on date,                                                 -- inclusive; null = no end date
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  revoke_reason text check (char_length(revoke_reason) <= 300),
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint partner_dates check (ends_on is null or ends_on >= starts_on)
);
create unique index partner_assignments_one_open on public.partner_assignments (user_id, role_key) where revoked_at is null;
create trigger partner_assignments_touch before update on public.partner_assignments for each row execute function public.touch_updated_at();

create table public.partner_locations (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.partner_assignments(id) on delete cascade,
  city_id uuid not null references public.cities(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (assignment_id, city_id)
);
create index on public.partner_locations (city_id);

create table public.partner_event_overrides (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.partner_assignments(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  mode text not null check (mode in ('grant','exclude')),
  added_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (assignment_id, event_id)
);
create index on public.partner_event_overrides (event_id);

create table public.partner_permissions (
  assignment_id uuid primary key references public.partner_assignments(id) on delete cascade,
  tickets_sold boolean not null default false,
  gross_sales_refunds boolean not null default false,
  event_revenue boolean not null default false,
  processing_fees boolean not null default false,
  vat boolean not null default false,
  cost_details boolean not null default false,
  profit_split boolean not null default false,
  sponsorships boolean not null default false,
  payouts boolean not null default false,
  cost_approvals boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint approvals_need_cost_details check (not cost_approvals or cost_details)
);

create table public.partner_payouts (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.partner_assignments(id) on delete restrict,
  event_id uuid references public.events(id) on delete restrict,   -- null = adjustments only
  currency text not null check (currency ~ '^[a-z]{3}$'),
  due_on date not null,
  total_cents int not null,                                         -- partner's amount; negative = carried forward
  status text not null check (status in ('scheduled','paid','carried_forward')),
  carried_into_payout_id uuid references public.partner_payouts(id) on delete restrict,
  paid_on date,
  reference text check (char_length(reference) <= 120),
  paid_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint paid_has_date check (status <> 'paid' or paid_on is not null),
  constraint carried_is_negative check (status <> 'carried_forward' or total_cents < 0)
);
create unique index partner_payouts_one_per_event on public.partner_payouts (event_id) where event_id is not null;
create index on public.partner_payouts (assignment_id, created_at);
create trigger partner_payouts_touch before update on public.partner_payouts for each row execute function public.touch_updated_at();

create table public.partner_costs (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.partner_assignments(id) on delete restrict,
  event_id uuid references public.events(id) on delete restrict,   -- null = regional (not tied to one event)
  amount_cents int not null check (amount_cents > 0 and amount_cents <= 100000000),
  currency text not null check (currency ~ '^[a-z]{3}$'),
  category text not null check (category in ('venue','av_production','catering','marketing','printing','travel','staff',
                                             'city_partner','insurance','software','other')),
  description text not null check (char_length(description) between 2 and 300),
  cost_type text not null check (cost_type in ('shared','individual')),
  incurred_by text not null check (incurred_by in ('hq','partner')),
  status text not null check (status in ('draft','pending','approved','rejected','recorded')),
  receipt_path text,
  version int not null default 1,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  submitted_by uuid references auth.users(id) on delete set null,
  submitted_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  rejection_reason text check (char_length(rejection_reason) between 2 and 500),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  settled_payout_id uuid references public.partner_payouts(id) on delete restrict,   -- the payout it was last settled in
  settled_amount_cents int,                                                          -- the amount that payout counted
  constraint cost_status_matches_type check ((cost_type = 'individual') = (status = 'recorded')),
  constraint rejected_has_reason check (status <> 'rejected' or rejection_reason is not null),
  constraint decided_has_decider check (status not in ('approved','rejected') or (decided_by is not null and decided_at is not null)),
  constraint receipt_in_cost_folder check (receipt_path is null or (receipt_path like id::text || '/%' and char_length(receipt_path) <= 300))
);
create index on public.partner_costs (assignment_id, status);
create index on public.partner_costs (event_id);
create trigger partner_costs_touch before update on public.partner_costs for each row execute function public.touch_updated_at();

-- Every state of every cost, kept even after the cost is deleted (no foreign key on purpose).
create table public.partner_cost_versions (
  id uuid primary key default gen_random_uuid(),
  cost_id uuid not null,
  version int not null,
  action text not null check (action in ('created','edited','submitted','approved','rejected','receipt','deleted')),
  snapshot jsonb not null,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index on public.partner_cost_versions (cost_id, changed_at);

create table public.partner_sponsorships (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.partner_assignments(id) on delete restrict,   -- the partner who secured it
  event_id uuid references public.events(id) on delete restrict,                            -- null = regional
  sponsor_name text not null check (char_length(sponsor_name) between 2 and 160),
  amount_cents int not null check (amount_cents > 0 and amount_cents <= 100000000),
  currency text not null check (currency ~ '^[a-z]{3}$'),
  received_on date,
  notes text check (char_length(notes) <= 300),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  settled_payout_id uuid references public.partner_payouts(id) on delete restrict,
  settled_amount_cents int
);
create index on public.partner_sponsorships (assignment_id);
create index on public.partner_sponsorships (event_id);
create trigger partner_sponsorships_touch before update on public.partner_sponsorships for each row execute function public.touch_updated_at();

create table public.partner_payout_lines (
  id uuid primary key default gen_random_uuid(),
  payout_id uuid not null references public.partner_payouts(id) on delete restrict,
  line_type text not null check (line_type in ('event_share','revenue_adjustment','cost_adjustment','sponsorship_adjustment',
                                               'regional_cost','regional_sponsorship','carried_balance')),
  event_id uuid references public.events(id) on delete restrict,
  cost_id uuid references public.partner_costs(id) on delete restrict,
  sponsorship_id uuid references public.partner_sponsorships(id) on delete restrict,
  description text not null check (char_length(description) <= 300),
  amount_cents int not null,          -- partner's amount (positive: HQ pays the partner; negative: deducted)
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.partner_payout_lines (payout_id);

-- What the payouts so far have counted for each event (revenue − fees − VAT); costs and sponsorships keep their own.
create table public.partner_event_settlements (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.partner_assignments(id) on delete restrict,
  event_id uuid not null unique references public.events(id) on delete restrict,
  base_cents bigint not null,
  revenue_cents bigint not null,
  fees_cents bigint not null,
  vat_cents bigint not null,
  updated_at timestamptz not null default now()
);

-- RLS: reads for admins (who may see) or super admins (money); writes only through the functions below.
alter table public.partner_assignments enable row level security;
alter table public.partner_locations enable row level security;
alter table public.partner_event_overrides enable row level security;
alter table public.partner_permissions enable row level security;
alter table public.partner_payouts enable row level security;
alter table public.partner_costs enable row level security;
alter table public.partner_cost_versions enable row level security;
alter table public.partner_sponsorships enable row level security;
alter table public.partner_payout_lines enable row level security;
alter table public.partner_event_settlements enable row level security;
create policy partner_assignments_admin_read on public.partner_assignments for select using (public.is_admin());
create policy partner_locations_admin_read on public.partner_locations for select using (public.is_admin());
create policy partner_event_overrides_admin_read on public.partner_event_overrides for select using (public.is_admin());
create policy partner_permissions_admin_read on public.partner_permissions for select using (public.is_admin());
create policy partner_payouts_super_read on public.partner_payouts for select using (public.is_super_admin());
create policy partner_costs_super_read on public.partner_costs for select using (public.is_super_admin());
create policy partner_cost_versions_super_read on public.partner_cost_versions for select using (public.is_super_admin());
create policy partner_sponsorships_super_read on public.partner_sponsorships for select using (public.is_super_admin());
create policy partner_payout_lines_super_read on public.partner_payout_lines for select using (public.is_super_admin());
create policy partner_event_settlements_super_read on public.partner_event_settlements for select using (public.is_super_admin());
revoke insert, update, delete on public.partner_assignments, public.partner_locations, public.partner_event_overrides,
  public.partner_permissions, public.partner_payouts, public.partner_costs, public.partner_cost_versions,
  public.partner_sponsorships, public.partner_payout_lines, public.partner_event_settlements from anon, authenticated;

-- ---------- 4. internal helpers ----------
-- 'revoked' | 'scheduled' | 'active' | 'ended' (dates are calendar days, UTC; the end date is the last day of access).
create or replace function public.partner_state(p_revoked timestamptz, p_starts date, p_ends date) returns text
language sql stable set search_path = public as $$
  select case when p_revoked is not null then 'revoked'
              when p_starts > current_date then 'scheduled'
              when p_ends is not null and p_ends < current_date then 'ended'
              else 'active' end
$$;

-- The caller's active European partner assignment, only in a session verified with the authenticator code.
create or replace function public.partner_current_assignment() returns uuid
language sql stable security definer set search_path = public as $$
  select a.id from public.partner_assignments a
   where auth.uid() is not null and a.user_id = auth.uid() and a.role_key = 'european_partner' and public.has_mfa()
     and public.partner_state(a.revoked_at, a.starts_on, a.ends_on) = 'active'
   limit 1
$$;

-- Events an assignment may see: assigned cities, plus granted events, minus excluded events. Nothing else.
create or replace function public.partner_event_ids(p_assignment uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select e.id from public.events e
   where (e.city_id in (select l.city_id from public.partner_locations l where l.assignment_id = p_assignment)
          or e.id in (select o.event_id from public.partner_event_overrides o where o.assignment_id = p_assignment and o.mode = 'grant'))
     and e.id not in (select o.event_id from public.partner_event_overrides o where o.assignment_id = p_assignment and o.mode = 'exclude')
$$;

create or replace function public.partner_permission_groups() returns text[]
language sql immutable as $$
  select array['tickets_sold','gross_sales_refunds','event_revenue','processing_fees','vat','cost_details','profit_split',
               'sponsorships','payouts','cost_approvals']
$$;

create or replace function public.partner_perms(p_assignment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select to_jsonb(p) - 'assignment_id' - 'updated_by' - 'updated_at' from public.partner_permissions p
                    where p.assignment_id = p_assignment),
                  (select jsonb_object_agg(g, false) from unnest(public.partner_permission_groups()) g))
$$;

create or replace function public.partner_has(p_assignment uuid, p_group text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((public.partner_perms(p_assignment) ->> p_group)::boolean, false)
$$;

-- Keeps only the keys of the data groups that are on. Unknown keys are dropped (safe default).
create or replace function public.partner_mask(p_fig jsonb, p_perms jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(coalesce(p_fig, '{}')) as x(k, v)
   where coalesce((p_perms ->> (case k
           when 'tickets_sold' then 'tickets_sold'
           when 'gross_sales_cents' then 'gross_sales_refunds' when 'refunds_cents' then 'gross_sales_refunds'
           when 'chargebacks_cents' then 'gross_sales_refunds'
           when 'revenue_cents' then 'event_revenue'
           when 'processing_fees_cents' then 'processing_fees' when 'payments_without_fee' then 'processing_fees'
           when 'vat_rate_bp' then 'vat' when 'vat_cents' then 'vat'
           when 'approved_shared_costs_cents' then 'cost_details'
           when 'sponsorships_cents' then 'sponsorships'
           when 'shared_expenses_cents' then 'profit_split' when 'distributable_profit_cents' then 'profit_split'
           when 'partner_share_cents' then 'profit_split' when 'hq_share_cents' then 'profit_split'
           end))::boolean, false)
$$;

-- A Stripe fee in the payment's currency: as is when no conversion happened, otherwise ÷ Stripe's exchange rate,
-- rounded half up. NULL when it can't be known (no fee yet, or a conversion without a recorded rate).
create or replace function public.partner_fee_in(p_fee int, p_fee_currency text, p_rate numeric, p_currency text) returns bigint
language sql immutable as $$
  select case when p_fee is null then null
              when coalesce(p_fee_currency, 'usd') = p_currency then p_fee::bigint
              when p_rate > 0 then round(p_fee / p_rate)::bigint
              else null end
$$;

-- The figures of one event, in its currency (see the header for the rules).
create or replace function public.partner_event_figures(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e record; gross bigint; refunds bigint; cb bigint; fees bigint; nofee int; dfees bigint; other int; sold int;
  revenue bigint; vat bigint; costs bigint; spons bigint; profit bigint;
begin
  select ev.id, ev.currency, ev.vat_rate_bp into e from public.events ev where ev.id = p_event;
  if not found then return null; end if;
  with p as (
    select py.id, coalesce(py.amount_total_cents, 0)::bigint as amt, py.fee_cents, py.fee_currency, py.fee_exchange_rate, py.currency,
           least(py.refunded_cents, coalesce(py.amount_total_cents, 0))::bigint as ref
      from public.payments py
     where py.event_id = p_event and py.kind in ('ticket','presenter') and py.currency = e.currency
       and py.status in ('paid','partially_refunded','refunded')
  ), d as (
    select p.id, least(coalesce(sum(x.amount_cents), 0), greatest(p.amt - p.ref, 0))::bigint as cb
      from p left join public.payment_disputes x on x.payment_id = p.id and x.status in ('needs_response','under_review','lost')
     group by p.id, p.amt, p.ref
  )
  select coalesce(sum(p.amt), 0), coalesce(sum(p.ref), 0), coalesce(sum(d.cb), 0),
         coalesce(sum(public.partner_fee_in(p.fee_cents, p.fee_currency, p.fee_exchange_rate, p.currency)), 0),
         count(*) filter (where p.amt > 0 and public.partner_fee_in(p.fee_cents, p.fee_currency, p.fee_exchange_rate, p.currency) is null)
    into gross, refunds, cb, fees, nofee
    from p join d on d.id = p.id;
  select coalesce(sum(public.partner_fee_in(x.fee_cents, x.fee_currency, x.fee_exchange_rate, x.currency)), 0) into dfees
    from public.payment_disputes x join public.payments py on py.id = x.payment_id
   where py.event_id = p_event and py.kind in ('ticket','presenter') and x.currency = e.currency and x.fee_cents is not null;
  select count(*) into other from public.payments py
   where py.event_id = p_event and py.kind in ('ticket','presenter') and py.currency <> e.currency
     and py.status in ('paid','partially_refunded','refunded');
  select count(*) into sold from public.tickets t where t.event_id = p_event and t.status = 'valid' and t.source in ('paid','presenter');
  revenue := gross - refunds - cb;
  fees := fees + dfees;
  vat := case when e.vat_rate_bp is null then null else round(revenue::numeric * e.vat_rate_bp / (10000 + e.vat_rate_bp))::bigint end;
  select coalesce(sum(amount_cents), 0) into costs from public.partner_costs
   where event_id = p_event and cost_type = 'shared' and status = 'approved' and currency = e.currency;
  select coalesce(sum(amount_cents), 0) into spons from public.partner_sponsorships where event_id = p_event and currency = e.currency;
  profit := case when vat is null then null else revenue - fees - vat - costs + spons end;
  return jsonb_build_object(
    'currency', e.currency, 'tickets_sold', sold,
    'gross_sales_cents', gross, 'refunds_cents', refunds, 'chargebacks_cents', cb, 'revenue_cents', revenue,
    'processing_fees_cents', fees, 'payments_without_fee', nofee,
    'vat_rate_bp', e.vat_rate_bp, 'vat_cents', vat,
    'approved_shared_costs_cents', costs, 'sponsorships_cents', spons,
    'shared_expenses_cents', case when vat is null then null else fees + vat + costs end,
    'distributable_profit_cents', profit,
    'partner_share_cents', profit / 2,                       -- integer division truncates toward zero
    'hq_share_cents', profit - profit / 2,
    'payments_in_other_currency', other, 'vat_rate_missing', e.vat_rate_bp is null);
end $$;

create or replace function public.partner_event_label(p_event uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(e.event_type || ': ', '') || e.theme || ' (' || c.name || ', ' || to_char(coalesce((e.starts_at at time zone e.timezone)::date, e.planned_month), 'Mon YYYY') || ')'
    from public.events e join public.cities c on c.id = e.city_id where e.id = p_event
$$;

create or replace function public.partner_person(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('user_id', u.id, 'email', u.email,
    'name', coalesce(nullif(mp.full_name, ''), nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), u.email))
    from auth.users u left join public.profiles p on p.id = u.id left join public.member_profiles mp on mp.user_id = u.id
   where u.id = p_user
$$;

create or replace function public.partner_audit(p_action text, p_entity text, p_entity_id text, p_assignment uuid, p_before jsonb, p_after jsonb)
returns void
language sql security definer set search_path = public as $$
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), p_action, p_entity, p_entity_id,
          jsonb_build_object('assignment_id', p_assignment, 'before', p_before, 'after', p_after));
$$;

create or replace function public.partner_assignment_row(p_assignment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(a) - 'created_at' - 'updated_at' from public.partner_assignments a where a.id = p_assignment
$$;

-- An open assignment = not revoked and not past its end date. A city or an event belongs to at most one, so the
-- 50/50 split of an event always has exactly one partner.
create or replace function public.partner_open(p_assignment uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.partner_assignments a where a.id = p_assignment
                  and public.partner_state(a.revoked_at, a.starts_on, a.ends_on) in ('active','scheduled'))
$$;

create or replace function public.partner_event_owner(p_event uuid, p_except uuid default null) returns uuid
language sql stable security definer set search_path = public as $$
  select a.id from public.partner_assignments a
   where a.id is distinct from p_except and public.partner_open(a.id)
     and p_event in (select public.partner_event_ids(a.id))
   limit 1
$$;

-- ---------- 5. admin: assignments, locations, permissions, audit (is_admin(), with MFA) ----------
create or replace function public.admin_partner_candidates(p_query text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := '%' || replace(replace(replace(lower(trim(coalesce(p_query, ''))), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_query, ''))) < 2 then raise exception 'Type at least 2 characters' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(x order by x->>'name') from (
    select public.partner_person(m.user_id) || jsonb_build_object('vip_access', public.vip_access(m.user_id),
             'has_open_assignment', exists (select 1 from public.partner_assignments a where a.user_id = m.user_id and a.revoked_at is null)) as x
      from public.vip_memberships m join auth.users u on u.id = m.user_id
      left join public.member_profiles mp on mp.user_id = m.user_id left join public.profiles p on p.id = m.user_id
     where public.vip_has_access(m.user_id)
       and (lower(u.email) like q or lower(coalesce(mp.full_name, '')) like q
            or lower(concat_ws(' ', p.first_name, p.last_name)) like q)
     limit 20) s), '[]');
end $$;

create or replace function public.admin_assign_partner(p_user uuid, p_starts date, p_ends date default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare aid uuid;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then raise exception 'Account not found' using errcode = '22023'; end if;
  if not public.vip_has_access(p_user) then raise exception 'Only current VIP members can be assigned as partners' using errcode = '22023'; end if;
  if p_starts is null then raise exception 'Choose a start date' using errcode = '22023'; end if;
  if p_ends is not null and p_ends < p_starts then raise exception 'The end date is before the start date' using errcode = '22023'; end if;
  if exists (select 1 from public.partner_assignments where user_id = p_user and role_key = 'european_partner' and revoked_at is null) then
    raise exception 'This member already has a partner assignment. Change its dates instead.' using errcode = '23505';
  end if;
  insert into public.partner_assignments (user_id, role_key, starts_on, ends_on, granted_by)
  values (p_user, 'european_partner', p_starts, p_ends, auth.uid()) returning id into aid;
  insert into public.partner_permissions (assignment_id, updated_by) values (aid, auth.uid());
  perform public.partner_audit('partner_assigned', 'partner_assignments', aid::text, aid, null, public.partner_assignment_row(aid));
  return aid;
end $$;

create or replace function public.admin_update_partner_dates(p_assignment uuid, p_starts date, p_ends date) returns void
language plpgsql security definer set search_path = public as $$
declare before jsonb;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  before := public.partner_assignment_row(p_assignment);
  if before is null then raise exception 'Assignment not found' using errcode = '22023'; end if;
  if before->>'revoked_at' is not null then raise exception 'This assignment was revoked. Assign the member again instead.' using errcode = '22023'; end if;
  if p_starts is null then raise exception 'Choose a start date' using errcode = '22023'; end if;
  if p_ends is not null and p_ends < p_starts then raise exception 'The end date is before the start date' using errcode = '22023'; end if;
  update public.partner_assignments set starts_on = p_starts, ends_on = p_ends where id = p_assignment;
  perform public.partner_audit('partner_dates_changed', 'partner_assignments', p_assignment::text, p_assignment, before, public.partner_assignment_row(p_assignment));
end $$;

-- Takes effect immediately: every partner function checks revoked_at on each call.
create or replace function public.admin_revoke_partner(p_assignment uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare before jsonb;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  before := public.partner_assignment_row(p_assignment);
  if before is null then raise exception 'Assignment not found' using errcode = '22023'; end if;
  if before->>'revoked_at' is not null then return; end if;
  update public.partner_assignments set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = nullif(left(trim(p_reason), 300), '')
   where id = p_assignment;
  perform public.partner_audit('partner_revoked', 'partner_assignments', p_assignment::text, p_assignment, before, public.partner_assignment_row(p_assignment));
end $$;

create or replace function public.admin_set_partner_location(p_assignment uuid, p_city uuid, p_assigned boolean) returns void
language plpgsql security definer set search_path = public as $$
declare had boolean; other uuid;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not exists (select 1 from public.partner_assignments where id = p_assignment) then raise exception 'Assignment not found' using errcode = '22023'; end if;
  if not exists (select 1 from public.cities where id = p_city) then raise exception 'Location not found' using errcode = '22023'; end if;
  had := exists (select 1 from public.partner_locations where assignment_id = p_assignment and city_id = p_city);
  if coalesce(p_assigned, false) = had then return; end if;
  if p_assigned then
    if not public.partner_open(p_assignment) then raise exception 'This assignment has ended or was revoked' using errcode = '22023'; end if;
    select l.assignment_id into other from public.partner_locations l
     where l.city_id = p_city and l.assignment_id <> p_assignment and public.partner_open(l.assignment_id) limit 1;
    if other is null then
      select o.assignment_id into other from public.partner_event_overrides o join public.events e on e.id = o.event_id
       where e.city_id = p_city and o.mode = 'grant' and o.assignment_id <> p_assignment and public.partner_open(o.assignment_id) limit 1;
    end if;
    if other is not null then raise exception 'Another partner already has this location (or one of its events)' using errcode = '23505'; end if;
    insert into public.partner_locations (assignment_id, city_id, added_by) values (p_assignment, p_city, auth.uid());
  else
    delete from public.partner_locations where assignment_id = p_assignment and city_id = p_city;
  end if;
  perform public.partner_audit(case when p_assigned then 'partner_location_added' else 'partner_location_removed' end,
    'partner_locations', p_assignment::text, p_assignment,
    jsonb_build_object('city_id', p_city, 'assigned', had), jsonb_build_object('city_id', p_city, 'assigned', p_assigned));
end $$;

-- p_mode: 'grant' (an event outside the assigned locations), 'exclude' (hide one event of an assigned location),
-- or null (remove the override).
create or replace function public.admin_set_partner_event_access(p_assignment uuid, p_event uuid, p_mode text) returns void
language plpgsql security definer set search_path = public as $$
declare before text; other uuid;
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not exists (select 1 from public.partner_assignments where id = p_assignment) then raise exception 'Assignment not found' using errcode = '22023'; end if;
  if not exists (select 1 from public.events where id = p_event) then raise exception 'Event not found' using errcode = '22023'; end if;
  if p_mode is not null and p_mode not in ('grant','exclude') then raise exception 'Unknown access mode' using errcode = '22023'; end if;
  select mode into before from public.partner_event_overrides where assignment_id = p_assignment and event_id = p_event;
  if before is not distinct from p_mode then return; end if;
  if p_mode = 'grant' then
    if not public.partner_open(p_assignment) then raise exception 'This assignment has ended or was revoked' using errcode = '22023'; end if;
    other := public.partner_event_owner(p_event, p_assignment);
    if other is not null then raise exception 'Another partner already has this event' using errcode = '23505'; end if;
  end if;
  delete from public.partner_event_overrides where assignment_id = p_assignment and event_id = p_event;
  if p_mode is not null then
    insert into public.partner_event_overrides (assignment_id, event_id, mode, added_by) values (p_assignment, p_event, p_mode, auth.uid());
  end if;
  perform public.partner_audit('partner_event_access', 'partner_event_overrides', p_assignment::text, p_assignment,
    jsonb_build_object('event_id', p_event, 'mode', before), jsonb_build_object('event_id', p_event, 'mode', p_mode));
end $$;

-- p_permissions: {"tickets_sold": true, ...}. Groups left out are switched off. 'cost_approvals' needs 'cost_details'.
create or replace function public.admin_set_partner_permissions(p_assignment uuid, p_permissions jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare before jsonb; after jsonb; k text; g text[] := public.partner_permission_groups();
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not exists (select 1 from public.partner_assignments where id = p_assignment) then raise exception 'Assignment not found' using errcode = '22023'; end if;
  if jsonb_typeof(p_permissions) <> 'object' then raise exception 'Invalid permissions' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_permissions) loop
    if not (k = any(g)) then raise exception 'Unknown data group: %', k using errcode = '22023'; end if;
    if jsonb_typeof(p_permissions -> k) <> 'boolean' then raise exception 'Invalid value for %', k using errcode = '22023'; end if;
  end loop;
  if coalesce((p_permissions->>'cost_approvals')::boolean, false) and not coalesce((p_permissions->>'cost_details')::boolean, false) then
    raise exception 'Cost approvals needs Cost details to be on' using errcode = '22023';
  end if;
  before := public.partner_perms(p_assignment);
  insert into public.partner_permissions as pp (assignment_id, tickets_sold, gross_sales_refunds, event_revenue, processing_fees, vat,
    cost_details, profit_split, sponsorships, payouts, cost_approvals, updated_by, updated_at)
  values (p_assignment,
    coalesce((p_permissions->>'tickets_sold')::boolean, false), coalesce((p_permissions->>'gross_sales_refunds')::boolean, false),
    coalesce((p_permissions->>'event_revenue')::boolean, false), coalesce((p_permissions->>'processing_fees')::boolean, false),
    coalesce((p_permissions->>'vat')::boolean, false), coalesce((p_permissions->>'cost_details')::boolean, false),
    coalesce((p_permissions->>'profit_split')::boolean, false), coalesce((p_permissions->>'sponsorships')::boolean, false),
    coalesce((p_permissions->>'payouts')::boolean, false), coalesce((p_permissions->>'cost_approvals')::boolean, false),
    auth.uid(), now())
  on conflict (assignment_id) do update set tickets_sold = excluded.tickets_sold, gross_sales_refunds = excluded.gross_sales_refunds,
    event_revenue = excluded.event_revenue, processing_fees = excluded.processing_fees, vat = excluded.vat,
    cost_details = excluded.cost_details, profit_split = excluded.profit_split, sponsorships = excluded.sponsorships,
    payouts = excluded.payouts, cost_approvals = excluded.cost_approvals, updated_by = excluded.updated_by, updated_at = now();
  after := public.partner_perms(p_assignment);
  if after is distinct from before then
    perform public.partner_audit('partner_permissions_changed', 'partner_permissions', p_assignment::text, p_assignment, before, after);
  end if;
  return after;
end $$;

-- One click: "European partnership model" turns on every data group.
create or replace function public.admin_apply_partner_preset(p_assignment uuid, p_preset text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_preset <> 'european_partnership_model' then raise exception 'Unknown preset' using errcode = '22023'; end if;
  return public.admin_set_partner_permissions(p_assignment, (select jsonb_object_agg(g, true) from unnest(public.partner_permission_groups()) g));
end $$;

create or replace function public.admin_partners() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'role', a.role_key, 'starts_on', a.starts_on, 'ends_on', a.ends_on,
      'state', public.partner_state(a.revoked_at, a.starts_on, a.ends_on),
      'revoked_at', a.revoked_at, 'revoke_reason', a.revoke_reason, 'created_at', a.created_at,
      'person', public.partner_person(a.user_id),
      'locations', coalesce((select jsonb_agg(jsonb_build_object('city_id', c.id, 'name', c.name, 'country_code', c.country_code) order by c.name)
          from public.partner_locations l join public.cities c on c.id = l.city_id where l.assignment_id = a.id), '[]'),
      'overrides', coalesce((select jsonb_agg(jsonb_build_object('event_id', o.event_id, 'mode', o.mode, 'label', public.partner_event_label(o.event_id))
          order by o.created_at) from public.partner_event_overrides o where o.assignment_id = a.id), '[]'),
      'events_visible', (select count(*) from public.partner_event_ids(a.id)),
      'permissions', public.partner_perms(a.id),
      'pending_shared_costs', (select count(*) from public.partner_costs pc where pc.assignment_id = a.id and pc.status = 'pending'))
    order by (a.revoked_at is null) desc, a.created_at desc) from public.partner_assignments a), '[]');
end $$;

create or replace function public.admin_partner_audit(p_assignment uuid, p_limit int default 200) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('at', l.created_at, 'action', l.action, 'entity', l.entity,
      'entity_id', l.entity_id, 'actor', public.partner_person(l.actor_id)->>'name', 'before', l.details->'before', 'after', l.details->'after')
      order by l.created_at desc, l.id desc)
    from (select * from public.audit_logs where details->>'assignment_id' = p_assignment::text
          order by created_at desc, id desc limit least(greatest(coalesce(p_limit, 200), 1), 1000)) l), '[]');
end $$;

-- ---------- 6. super administrators: event finance settings, costs, sponsorships, payouts ----------
create or replace function public.admin_set_event_finance(p_event uuid, p_currency text, p_vat_rate_bp int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() or not public.has_role('super_admin') then
    raise exception 'Only super administrators can change an event''s currency or VAT rate' using errcode = '42501';
  end if;
  if lower(coalesce(p_currency, '')) !~ '^[a-z]{3}$' then raise exception 'Enter a 3-letter currency code' using errcode = '22023'; end if;
  if p_vat_rate_bp is not null and (p_vat_rate_bp < 0 or p_vat_rate_bp > 5000) then raise exception 'Enter a VAT rate between 0 and 50%%' using errcode = '22023'; end if;
  update public.events set currency = lower(p_currency), vat_rate_bp = p_vat_rate_bp where id = p_event;   -- events_guard_finance audits
  if not found then raise exception 'Event not found' using errcode = '22023'; end if;
end $$;

create or replace function public.partner_cost_snapshot(p_cost uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(c) - 'created_at' from public.partner_costs c where c.id = p_cost
$$;

create or replace function public.partner_cost_version(p_cost uuid, p_action text, p_snapshot jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.partner_cost_versions (cost_id, version, action, snapshot, changed_by)
  values (p_cost, coalesce((p_snapshot->>'version')::int, 1), p_action, p_snapshot, auth.uid());
$$;

-- Email the partner that a cost waits for them (only when they can act on it).
create or replace function public.partner_queue_cost_pending(p_cost uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c record; a record; who jsonb;
begin
  select * into c from public.partner_costs where id = p_cost;
  select * into a from public.partner_assignments where id = c.assignment_id;
  if c.status <> 'pending' or a.user_id is null or public.partner_state(a.revoked_at, a.starts_on, a.ends_on) <> 'active'
     or not public.partner_has(a.id, 'cost_approvals') then return; end if;
  who := public.partner_person(a.user_id);
  if coalesce(who->>'email', '') = '' then return; end if;
  perform public.enqueue_email('partner_cost_pending:' || c.id || ':' || c.version, who->>'email', 'partner_cost_pending',
    jsonb_build_object('name', who->>'name', 'amount_cents', c.amount_cents, 'currency', c.currency, 'category', c.category,
      'description', c.description, 'event', coalesce(public.partner_event_label(c.event_id), 'Regional (not tied to one event)')));
end $$;

create or replace function public.admin_save_partner_cost(p_cost uuid, p_assignment uuid, p_event uuid, p_amount_cents int,
  p_currency text, p_category text, p_description text, p_cost_type text, p_incurred_by text, p_submit boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare prev record; prev_status text; prev_settled uuid; cur text := lower(coalesce(p_currency, '')); ev record;
  nstatus text; cid uuid; before jsonb; after jsonb; to_pending boolean;
begin
  if not public.is_admin() or not public.has_role('super_admin') then
    raise exception 'Only super administrators can submit or edit costs' using errcode = '42501';
  end if;
  if p_cost is not null then
    select * into prev from public.partner_costs where id = p_cost for update;
    if not found then raise exception 'Cost not found' using errcode = '22023'; end if;
    prev_status := prev.status; prev_settled := prev.settled_payout_id;
    before := public.partner_cost_snapshot(p_cost);
    if prev_settled is not null and (prev.assignment_id, prev.event_id, prev.currency) is distinct from (p_assignment, p_event, cur) then
      raise exception 'This cost is settled in a payout: its partner, event and currency can''t change' using errcode = '22023';
    end if;
  end if;
  if not exists (select 1 from public.partner_assignments where id = p_assignment and revoked_at is null) then
    raise exception 'Choose a partner whose assignment is not revoked' using errcode = '22023';
  end if;
  if cur !~ '^[a-z]{3}$' then raise exception 'Enter a 3-letter currency code' using errcode = '22023'; end if;
  if p_event is not null then
    select id, currency into ev from public.events where id = p_event;
    if not found then raise exception 'Event not found' using errcode = '22023'; end if;
    if p_event not in (select public.partner_event_ids(p_assignment)) then
      raise exception 'This event isn''t assigned to that partner' using errcode = '22023'; end if;
    if ev.currency <> cur then raise exception 'Use the event''s currency (%)', upper(ev.currency) using errcode = '22023'; end if;
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > 100000000 then raise exception 'Enter an amount' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_description, ''))) < 2 then raise exception 'Describe the cost' using errcode = '22023'; end if;
  if p_cost_type not in ('shared','individual') then raise exception 'Choose shared or individual' using errcode = '22023'; end if;
  if p_incurred_by not in ('hq','partner') then raise exception 'Choose who incurred the cost' using errcode = '22023'; end if;
  -- New status: individual → recorded; shared → pending when submitted, when it was pending, or when it was approved
  -- (editing an approved cost always needs approval again); otherwise draft.
  nstatus := case when p_cost_type = 'individual' then 'recorded'
                  when coalesce(p_submit, false) or prev_status in ('pending','approved') then 'pending'
                  else 'draft' end;
  to_pending := nstatus = 'pending';
  if p_cost is null then
    insert into public.partner_costs (assignment_id, event_id, amount_cents, currency, category, description, cost_type, incurred_by,
      status, created_by, updated_by, submitted_by, submitted_at)
    values (p_assignment, p_event, p_amount_cents, cur, p_category, left(trim(p_description), 300), p_cost_type, p_incurred_by,
      nstatus, auth.uid(), auth.uid(), case when nstatus in ('pending','recorded') then auth.uid() end,
      case when nstatus in ('pending','recorded') then now() end)
    returning id into cid;
    after := public.partner_cost_snapshot(cid);
    perform public.partner_cost_version(cid, case when nstatus = 'pending' then 'submitted' else 'created' end, after);
    perform public.partner_audit('partner_cost_created', 'partner_costs', cid::text, p_assignment, null, after);
  else
    cid := p_cost;
    update public.partner_costs set assignment_id = p_assignment, event_id = p_event, amount_cents = p_amount_cents, currency = cur,
      category = p_category, description = left(trim(p_description), 300), cost_type = p_cost_type, incurred_by = p_incurred_by,
      status = nstatus, version = version + 1, updated_by = auth.uid(),
      submitted_by = case when nstatus in ('pending','recorded') then auth.uid() else null end,
      submitted_at = case when nstatus in ('pending','recorded') then now() else null end,
      decided_by = null, decided_at = null, rejection_reason = null
     where id = cid;
    after := public.partner_cost_snapshot(cid);
    perform public.partner_cost_version(cid, case when nstatus = 'pending' and prev_status <> 'pending' then 'submitted' else 'edited' end, after);
    perform public.partner_audit('partner_cost_edited', 'partner_costs', cid::text, p_assignment, before, after);
  end if;
  if to_pending then perform public.partner_queue_cost_pending(cid); end if;
  return jsonb_build_object('id', cid, 'status', nstatus);
end $$;

create or replace function public.admin_delete_partner_cost(p_cost uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c record; before jsonb;
begin
  if not public.is_admin() or not public.has_role('super_admin') then
    raise exception 'Only super administrators can delete costs' using errcode = '42501';
  end if;
  select * into c from public.partner_costs where id = p_cost for update;
  if not found then raise exception 'Cost not found' using errcode = '22023'; end if;
  if c.settled_payout_id is not null then raise exception 'This cost is settled in a payout. Edit it instead; the change is settled on the next payout.' using errcode = '22023'; end if;
  before := public.partner_cost_snapshot(p_cost);
  delete from public.partner_costs where id = p_cost;
  perform public.partner_cost_version(p_cost, 'deleted', before);
  perform public.partner_audit('partner_cost_deleted', 'partner_costs', p_cost::text, c.assignment_id, before, null);
end $$;

-- The receipt must already be uploaded to partner-receipts/<cost id>/… (super admins only, storage policy below).
create or replace function public.admin_set_partner_cost_receipt(p_cost uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if not public.is_admin() or not public.has_role('super_admin') then
    raise exception 'Only super administrators can manage receipts' using errcode = '42501';
  end if;
  select * into c from public.partner_costs where id = p_cost for update;
  if not found then raise exception 'Cost not found' using errcode = '22023'; end if;
  if p_path is not null and (p_path not like p_cost::text || '/%'
       or not exists (select 1 from storage.objects where bucket_id = 'partner-receipts' and name = p_path)) then
    raise exception 'Upload the receipt first' using errcode = '22023';
  end if;
  update public.partner_costs set receipt_path = p_path, updated_by = auth.uid() where id = p_cost;
  perform public.partner_cost_version(p_cost, 'receipt', public.partner_cost_snapshot(p_cost));
  perform public.partner_audit('partner_cost_receipt', 'partner_costs', p_cost::text, c.assignment_id,
    jsonb_build_object('receipt_path', c.receipt_path), jsonb_build_object('receipt_path', p_path));
end $$;

create or replace function public.partner_cost_json(c public.partner_costs) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'assignment_id', c.assignment_id, 'event_id', c.event_id,
    'event', coalesce(public.partner_event_label(c.event_id), 'Regional'), 'amount_cents', c.amount_cents, 'currency', c.currency,
    'category', c.category, 'description', c.description, 'cost_type', c.cost_type, 'incurred_by', c.incurred_by,
    'status', c.status, 'version', c.version, 'has_receipt', c.receipt_path is not null,
    'submitted_at', c.submitted_at, 'submitted_by', public.partner_person(c.submitted_by)->>'name',
    'decided_at', c.decided_at, 'decided_by', public.partner_person(c.decided_by)->>'name',
    'rejection_reason', c.rejection_reason, 'settled', c.settled_payout_id is not null)
$$;

-- Super admin cost list, with filters, and a warning per partner who has pending shared costs but can't approve them.
create or replace function public.admin_partner_costs(p_status text default null, p_assignment uuid default null, p_event uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() or not public.has_role('super_admin') then raise exception 'Not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'costs', coalesce((select jsonb_agg(public.partner_cost_json(c) || jsonb_build_object(
        'receipt_path', c.receipt_path, 'partner', public.partner_person(a.user_id)->>'name',
        'created_by', public.partner_person(c.created_by)->>'name', 'created_at', c.created_at,
        'settled_payout_id', c.settled_payout_id, 'settled_amount_cents', c.settled_amount_cents)
        order by c.created_at desc)
      from public.partner_costs c join public.partner_assignments a on a.id = c.assignment_id
     where (p_status is null or c.status = p_status) and (p_assignment is null or c.assignment_id = p_assignment)
       and (p_event is null or c.event_id = p_event)), '[]'),
    'warnings', coalesce((select jsonb_agg(jsonb_build_object('assignment_id', a.id, 'partner', public.partner_person(a.user_id)->>'name',
        'pending', (select count(*) from public.partner_costs c where c.assignment_id = a.id and c.status = 'pending'),
        'reason', case when public.partner_state(a.revoked_at, a.starts_on, a.ends_on) <> 'active' then 'inactive' else 'no_cost_approvals' end))
      from public.partner_assignments a
     where exists (select 1 from public.partner_costs c where c.assignment_id = a.id and c.status = 'pending')
       and (not public.partner_has(a.id, 'cost_approvals') or public.partner_state(a.revoked_at, a.starts_on, a.ends_on) <> 'active')), '[]'));
end $$;

create or replace function public.admin_partner_cost_versions(p_cost uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() or not public.has_role('super_admin') then raise exception 'Not authorized' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'action', v.action, 'at', v.changed_at,
      'by', public.partner_person(v.changed_by)->>'name', 'snapshot', v.snapshot) order by v.changed_at, v.id)
    from public.partner_cost_versions v where v.cost_id = p_cost), '[]');
end $$;

create or replace function public.admin_save_partner_sponsorship(p_id uuid, p_assignment uuid, p_event uuid, p_sponsor text,
  p_amount_cents int, p_currency text, p_received_on date default null, p_notes text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare prev record; cur text := lower(coalesce(p_currency, '')); ev record; sid uuid; before jsonb;
begin
  if not public.is_admin() or not public.has_role('super_admin') then
    raise exception 'Only super administrators can record sponsorships' using errcode = '42501';
  end if;
  if p_id is not null then
    select * into prev from public.partner_sponsorships where id = p_id for update;
    if not found then raise exception 'Sponsorship not found' using errcode = '22023'; end if;
    before := to_jsonb(prev);
    if prev.settled_payout_id is not null and (prev.assignment_id, prev.event_id, prev.currency) is distinct from (p_assignment, p_event, cur) then
      raise exception 'This sponsorship is settled in a payout: its partner, event and currency can''t change' using errcode = '22023';
    end if;
  end if;
  if not exists (select 1 from public.partner_assignments where id = p_assignment) then raise exception 'Partner not found' using errcode = '22023'; end if;
  if cur !~ '^[a-z]{3}$' then raise exception 'Enter a 3-letter currency code' using errcode = '22023'; end if;
  if p_event is not null then
    select id, currency into ev from public.events where id = p_event;
    if not found then raise exception 'Event not found' using errcode = '22023'; end if;
    if p_event not in (select public.partner_event_ids(p_assignment)) then
      raise exception 'This event isn''t assigned to that partner' using errcode = '22023'; end if;
    if ev.currency <> cur then raise exception 'Use the event''s currency (%)', upper(ev.currency) using errcode = '22023'; end if;
  end if;
  if char_length(trim(coalesce(p_sponsor, ''))) < 2 then raise exception 'Enter the sponsor''s name' using errcode = '22023'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > 100000000 then raise exception 'Enter an amount' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.partner_sponsorships (assignment_id, event_id, sponsor_name, amount_cents, currency, received_on, notes, created_by, updated_by)
    values (p_assignment, p_event, left(trim(p_sponsor), 160), p_amount_cents, cur, p_received_on, nullif(left(trim(p_notes), 300), ''), auth.uid(), auth.uid())
    returning id into sid;
  else
    sid := p_id;
    update public.partner_sponsorships set assignment_id = p_assignment, event_id = p_event, sponsor_name = left(trim(p_sponsor), 160),
      amount_cents = p_amount_cents, currency = cur, received_on = p_received_on, notes = nullif(left(trim(p_notes), 300), ''),
      updated_by = auth.uid() where id = sid;
  end if;
  perform public.partner_audit(case when p_id is null then 'partner_sponsorship_added' else 'partner_sponsorship_edited' end,
    'partner_sponsorships', sid::text, p_assignment, before, (select to_jsonb(s) from public.partner_sponsorships s where s.id = sid));
  return sid;
end $$;

create or replace function public.admin_delete_partner_sponsorship(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s record;
begin
  if not public.is_admin() or not public.has_role('super_admin') then
    raise exception 'Only super administrators can delete sponsorships' using errcode = '42501';
  end if;
  select * into s from public.partner_sponsorships where id = p_id for update;
  if not found then raise exception 'Sponsorship not found' using errcode = '22023'; end if;
  if s.settled_payout_id is not null then raise exception 'This sponsorship is settled in a payout and can''t be deleted' using errcode = '22023'; end if;
  delete from public.partner_sponsorships where id = p_id;
  perform public.partner_audit('partner_sponsorship_deleted', 'partner_sponsorships', p_id::text, s.assignment_id, to_jsonb(s), null);
end $$;

-- The lines the next payout would have (also used to create it). p_event: the event being paid out, or null for an
-- adjustments-only payout. Each line carries what to record as settled.
create or replace function public.partner_payout_preview(p_assignment uuid, p_event uuid, p_currency text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lines jsonb := '[]'; f jsonb; s record; x record; base bigint; counted bigint; delta bigint;
begin
  if p_event is not null then
    f := public.partner_event_figures(p_event);
    lines := lines || jsonb_build_array(jsonb_build_object('line_type', 'event_share', 'event_id', p_event,
      'description', 'Partner share (50%) of ' || public.partner_event_label(p_event),
      'amount_cents', (f->>'partner_share_cents')::bigint, 'details', f));
  end if;
  -- Events already settled: late refunds, chargebacks, fee or VAT changes; costs and sponsorships changed since.
  for s in select st.*, e.currency from public.partner_event_settlements st join public.events e on e.id = st.event_id
            where st.assignment_id = p_assignment and e.currency = p_currency and st.event_id is distinct from p_event
            order by st.event_id loop
    f := public.partner_event_figures(s.event_id);
    base := (f->>'revenue_cents')::bigint - (f->>'processing_fees_cents')::bigint - coalesce((f->>'vat_cents')::bigint, s.vat_cents);
    delta := base - s.base_cents;
    if delta <> 0 then
      lines := lines || jsonb_build_array(jsonb_build_object('line_type', 'revenue_adjustment', 'event_id', s.event_id,
        'description', 'Refunds, chargebacks, fees or VAT changed after payout: ' || public.partner_event_label(s.event_id),
        'amount_cents', delta / 2,
        'details', jsonb_build_object('before', jsonb_build_object('revenue_cents', s.revenue_cents, 'fees_cents', s.fees_cents, 'vat_cents', s.vat_cents, 'base_cents', s.base_cents),
                                      'after', jsonb_build_object('revenue_cents', f->'revenue_cents', 'fees_cents', f->'processing_fees_cents',
                                                                  'vat_cents', coalesce((f->>'vat_cents')::bigint, s.vat_cents), 'base_cents', base))));
    end if;
    for x in select c.* from public.partner_costs c where c.event_id = s.event_id and c.assignment_id = p_assignment loop
      counted := case when x.cost_type = 'shared' and x.status = 'approved' and x.currency = p_currency then x.amount_cents else 0 end;
      delta := counted - coalesce(x.settled_amount_cents, 0);
      if delta <> 0 then
        lines := lines || jsonb_build_array(jsonb_build_object('line_type', 'cost_adjustment', 'event_id', s.event_id, 'cost_id', x.id,
          'description', case when coalesce(x.settled_amount_cents, 0) = 0 then 'Cost approved after payout: '
                              when counted = 0 then 'Cost no longer approved: ' else 'Cost changed after payout: ' end
                         || x.category || ' — ' || public.partner_event_label(s.event_id),
          'amount_cents', -(delta / 2), 'details', jsonb_build_object('counted_cents', counted, 'previously_settled_cents', coalesce(x.settled_amount_cents, 0))));
      end if;
    end loop;
    for x in select sp.* from public.partner_sponsorships sp where sp.event_id = s.event_id and sp.assignment_id = p_assignment loop
      counted := case when x.currency = p_currency then x.amount_cents else 0 end;
      delta := counted - coalesce(x.settled_amount_cents, 0);
      if delta <> 0 then
        lines := lines || jsonb_build_array(jsonb_build_object('line_type', 'sponsorship_adjustment', 'event_id', s.event_id, 'sponsorship_id', x.id,
          'description', 'Sponsorship recorded or changed after payout: ' || public.partner_event_label(s.event_id),
          'amount_cents', delta / 2, 'details', jsonb_build_object('counted_cents', counted, 'previously_settled_cents', coalesce(x.settled_amount_cents, 0))));
      end if;
    end loop;
  end loop;
  -- Regional costs and sponsorships (not tied to one event).
  for x in select c.* from public.partner_costs c where c.assignment_id = p_assignment and c.event_id is null loop
    counted := case when x.cost_type = 'shared' and x.status = 'approved' and x.currency = p_currency then x.amount_cents else 0 end;
    delta := counted - case when x.currency = p_currency then coalesce(x.settled_amount_cents, 0) else 0 end;
    if delta <> 0 then
      lines := lines || jsonb_build_array(jsonb_build_object('line_type', 'regional_cost', 'cost_id', x.id,
        'description', 'Regional cost: ' || x.category, 'amount_cents', -(delta / 2),
        'details', jsonb_build_object('counted_cents', counted, 'previously_settled_cents', coalesce(x.settled_amount_cents, 0))));
    end if;
  end loop;
  for x in select sp.* from public.partner_sponsorships sp where sp.assignment_id = p_assignment and sp.event_id is null and sp.currency = p_currency loop
    delta := x.amount_cents - coalesce(x.settled_amount_cents, 0);
    if delta <> 0 then
      lines := lines || jsonb_build_array(jsonb_build_object('line_type', 'regional_sponsorship', 'sponsorship_id', x.id,
        'description', 'Regional sponsorship', 'amount_cents', delta / 2,
        'details', jsonb_build_object('counted_cents', x.amount_cents, 'previously_settled_cents', coalesce(x.settled_amount_cents, 0))));
    end if;
  end loop;
  -- Earlier negative payouts (the partner's half of a loss) carried into this one.
  for x in select p.* from public.partner_payouts p where p.assignment_id = p_assignment and p.currency = p_currency
            and p.status = 'carried_forward' and p.carried_into_payout_id is null order by p.created_at loop
    lines := lines || jsonb_build_array(jsonb_build_object('line_type', 'carried_balance', 'carried_payout_id', x.id,
      'description', 'Balance carried from the payout due ' || to_char(x.due_on, 'FMMonth FMDD, YYYY'), 'amount_cents', x.total_cents, 'details', '{}'::jsonb));
  end loop;
  return lines;
end $$;

create or replace function public.admin_create_partner_payout(p_assignment uuid, p_event uuid, p_currency text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare ev record; cur text; lines jsonb; l jsonb; total bigint; pid uuid; due date; f jsonb;
begin
  if not public.is_admin() or not public.has_role('super_admin') then
    raise exception 'Only super administrators can create partner payouts' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('partner_payout:' || p_assignment::text));
  if not exists (select 1 from public.partner_assignments where id = p_assignment) then raise exception 'Partner not found' using errcode = '22023'; end if;
  if p_event is not null then
    select e.*, public.partner_event_label(e.id) as label into ev from public.events e where e.id = p_event for update;
    if not found then raise exception 'Event not found' using errcode = '22023'; end if;
    if p_event not in (select public.partner_event_ids(p_assignment)) then raise exception 'This event isn''t assigned to that partner' using errcode = '22023'; end if;
    if ev.starts_at is null or ev.starts_at > now() then raise exception 'The event hasn''t taken place yet' using errcode = '22023'; end if;
    if ev.vat_rate_bp is null then raise exception 'Set the event''s VAT rate first' using errcode = '22023'; end if;
    if exists (select 1 from public.partner_payouts where event_id = p_event) then raise exception 'This event already has a payout. Later changes go on the next payout as adjustments.' using errcode = '23505'; end if;
    cur := ev.currency;
    due := (ev.starts_at at time zone ev.timezone)::date + 14;
  else
    cur := lower(coalesce(p_currency, ''));
    if cur !~ '^[a-z]{3}$' then raise exception 'Choose a currency' using errcode = '22023'; end if;
    due := current_date;
  end if;
  lines := public.partner_payout_preview(p_assignment, p_event, cur);
  if p_event is null and jsonb_array_length(lines) = 0 then raise exception 'There is nothing to settle in this currency' using errcode = '22023'; end if;
  select coalesce(sum((x->>'amount_cents')::bigint), 0) into total from jsonb_array_elements(lines) x;
  insert into public.partner_payouts (assignment_id, event_id, currency, due_on, total_cents, status, created_by)
  values (p_assignment, p_event, cur, due, total, case when total < 0 then 'carried_forward' else 'scheduled' end, auth.uid())
  returning id into pid;
  for l in select * from jsonb_array_elements(lines) loop
    insert into public.partner_payout_lines (payout_id, line_type, event_id, cost_id, sponsorship_id, description, amount_cents, details)
    values (pid, l->>'line_type', (l->>'event_id')::uuid, (l->>'cost_id')::uuid, (l->>'sponsorship_id')::uuid,
            left(l->>'description', 300), (l->>'amount_cents')::bigint, coalesce(l->'details', '{}'));
    -- Record what this payout settled.
    if l->>'line_type' = 'event_share' then
      f := l->'details';
      insert into public.partner_event_settlements (assignment_id, event_id, base_cents, revenue_cents, fees_cents, vat_cents)
      values (p_assignment, p_event, (f->>'revenue_cents')::bigint - (f->>'processing_fees_cents')::bigint - (f->>'vat_cents')::bigint,
              (f->>'revenue_cents')::bigint, (f->>'processing_fees_cents')::bigint, (f->>'vat_cents')::bigint);
      update public.partner_costs set settled_payout_id = pid, settled_amount_cents = amount_cents
       where event_id = p_event and assignment_id = p_assignment and cost_type = 'shared' and status = 'approved' and currency = cur;
      update public.partner_sponsorships set settled_payout_id = pid, settled_amount_cents = amount_cents
       where event_id = p_event and assignment_id = p_assignment and currency = cur;
    elsif l->>'line_type' = 'revenue_adjustment' then
      update public.partner_event_settlements set base_cents = (l->'details'->'after'->>'base_cents')::bigint,
        revenue_cents = (l->'details'->'after'->>'revenue_cents')::bigint, fees_cents = (l->'details'->'after'->>'fees_cents')::bigint,
        vat_cents = (l->'details'->'after'->>'vat_cents')::bigint, updated_at = now()
       where event_id = (l->>'event_id')::uuid;
    elsif l ? 'cost_id' then
      update public.partner_costs set settled_payout_id = pid, settled_amount_cents = (l->'details'->>'counted_cents')::int
       where id = (l->>'cost_id')::uuid;
    elsif l ? 'sponsorship_id' then
      update public.partner_sponsorships set settled_payout_id = pid, settled_amount_cents = (l->'details'->>'counted_cents')::int
       where id = (l->>'sponsorship_id')::uuid;
    elsif l->>'line_type' = 'carried_balance' then
      update public.partner_payouts set carried_into_payout_id = pid where id = (l->>'carried_payout_id')::uuid;
    end if;
  end loop;
  perform public.partner_audit('partner_payout_created', 'partner_payouts', pid::text, p_assignment, null,
    jsonb_build_object('event_id', p_event, 'currency', cur, 'total_cents', total, 'due_on', due, 'lines', jsonb_array_length(lines)));
  return pid;
end $$;

create or replace function public.admin_mark_partner_payout_paid(p_payout uuid, p_paid_on date, p_reference text) returns void
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if not public.is_admin() or not public.has_role('super_admin') then
    raise exception 'Only super administrators can record partner payouts' using errcode = '42501';
  end if;
  select * into p from public.partner_payouts where id = p_payout for update;
  if not found then raise exception 'Payout not found' using errcode = '22023'; end if;
  if p.status <> 'scheduled' then raise exception 'Only a scheduled payout can be marked as paid' using errcode = '22023'; end if;
  if p_paid_on is null then raise exception 'Enter the payment date' using errcode = '22023'; end if;
  if p.total_cents > 0 and char_length(trim(coalesce(p_reference, ''))) < 2 then raise exception 'Enter the payment reference' using errcode = '22023'; end if;
  update public.partner_payouts set status = 'paid', paid_on = p_paid_on, reference = nullif(left(trim(p_reference), 120), ''), paid_by = auth.uid()
   where id = p_payout;
  perform public.partner_audit('partner_payout_paid', 'partner_payouts', p_payout::text, p.assignment_id,
    jsonb_build_object('status', p.status), jsonb_build_object('status', 'paid', 'paid_on', p_paid_on, 'reference', p_reference));
end $$;

create or replace function public.partner_payouts_json(p_assignment uuid, p_internal boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id,
      'event_id', case when p_internal or p.event_id in (select public.partner_event_ids(p_assignment)) then p.event_id end,
      'event', case when p.event_id is null then null when p_internal or p.event_id in (select public.partner_event_ids(p_assignment))
                    then public.partner_event_label(p.event_id) else 'Event no longer assigned' end,
      'currency', p.currency, 'due_on', p.due_on, 'total_cents', p.total_cents, 'status', p.status, 'paid_on', p.paid_on,
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('type', l.line_type, 'description',
                  case when p_internal or l.event_id is null or l.event_id in (select public.partner_event_ids(p_assignment)) then l.description
                       else 'Adjustment for an event no longer assigned' end,
                  'amount_cents', l.amount_cents) || case when p_internal then jsonb_build_object('details', l.details) else '{}'::jsonb end
                  order by l.created_at, l.id), '[]') from public.partner_payout_lines l where l.payout_id = p.id))
      || case when p_internal then jsonb_build_object('reference', p.reference) else '{}'::jsonb end
    order by p.created_at desc), '[]')
    from public.partner_payouts p where p.assignment_id = p_assignment
$$;

-- Super admin view of one partner's money: full figures per event, regional items, next-payout preview, payouts.
create or replace function public.admin_partner_finance(p_assignment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare curs text[];
begin
  if not public.is_admin() or not public.has_role('super_admin') then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not exists (select 1 from public.partner_assignments where id = p_assignment) then raise exception 'Partner not found' using errcode = '22023'; end if;
  select array_agg(distinct c) into curs from (
    select e.currency c from public.events e where e.id in (select public.partner_event_ids(p_assignment))
    union select currency from public.partner_costs where assignment_id = p_assignment
    union select currency from public.partner_sponsorships where assignment_id = p_assignment
    union select currency from public.partner_payouts where assignment_id = p_assignment) z;
  return jsonb_build_object(
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'label', public.partner_event_label(e.id),
        'starts_at', e.starts_at, 'has_taken_place', e.starts_at is not null and e.starts_at <= now(),
        'country_code', c.country_code, 'figures', public.partner_event_figures(e.id),
        'payout_id', (select p.id from public.partner_payouts p where p.event_id = e.id),
        'pending_costs', (select count(*) from public.partner_costs pc where pc.event_id = e.id and pc.status = 'pending'))
        order by coalesce((e.starts_at at time zone e.timezone)::date, e.planned_month), e.id)
      from public.events e join public.cities c on c.id = e.city_id where e.id in (select public.partner_event_ids(p_assignment))), '[]'),
    'adjustments_preview', coalesce((select jsonb_agg(jsonb_build_object('currency', cu, 'lines', public.partner_payout_preview(p_assignment, null, cu)))
      from unnest(coalesce(curs, '{}')) cu), '[]'),
    'sponsorships', coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object('event', coalesce(public.partner_event_label(s.event_id), 'Regional'))
        order by s.created_at desc) from public.partner_sponsorships s where s.assignment_id = p_assignment), '[]'),
    'payouts', public.partner_payouts_json(p_assignment, true));
end $$;

-- ---------- 7. the partner (active assignment + authenticator code) ----------
-- Used by the sign-in page to decide whether to ask for the authenticator code. Only reports the caller's own role.
create or replace function public.my_partner_access() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('role', (select a.role_key from public.partner_assignments a
     where auth.uid() is not null and a.user_id = auth.uid() and public.partner_state(a.revoked_at, a.starts_on, a.ends_on) = 'active' limit 1),
    'mfa', public.has_mfa())
$$;

create or replace function public.partner_me() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a uuid; r record; perms jsonb;
begin
  a := public.partner_current_assignment();
  if a is null then return jsonb_build_object('access', false); end if;
  select * into r from public.partner_assignments where id = a;
  perms := public.partner_perms(a);
  return jsonb_build_object('access', true, 'role', r.role_key, 'starts_on', r.starts_on, 'ends_on', r.ends_on,
    'name', public.partner_person(r.user_id)->>'name',
    'groups', (select coalesce(jsonb_agg(g), '[]') from unnest(public.partner_permission_groups()) g where (perms->>g)::boolean),
    'locations', coalesce((select jsonb_agg(jsonb_build_object('name', c.name, 'country_code', c.country_code) order by c.name)
        from public.partner_locations l join public.cities c on c.id = l.city_id where l.assignment_id = a), '[]'));
end $$;

-- Sums every numeric key of a list of figure objects (nulls skipped; the VAT rate isn't summed).
create or replace function public.partner_sum_figures(p_figs jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_object_agg(k, s), '{}'::jsonb) from (
    select kv.k, sum((kv.v #>> '{}')::numeric)::bigint as s
      from jsonb_array_elements(coalesce(p_figs, '[]')) f(x), jsonb_each(f.x) kv(k, v)
     where jsonb_typeof(kv.v) = 'number' and kv.k <> 'vat_rate_bp' group by kv.k) t
$$;

-- Per event, plus totals by month and to date (per currency). Groups that are off are absent, not zero.
create or replace function public.partner_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a uuid; perms jsonb; out jsonb; evs jsonb; any_figures boolean;
begin
  a := public.partner_current_assignment();
  if a is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  perms := public.partner_perms(a);
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'currency', e.currency, 'f', public.partner_event_figures(e.id),
           'month', date_trunc('month', coalesce((e.starts_at at time zone e.timezone)::date, e.planned_month))::date)), '[]')
    into evs from public.events e where e.id in (select public.partner_event_ids(a));
  any_figures := exists (select 1 from unnest(array['tickets_sold','gross_sales_refunds','event_revenue','processing_fees','vat',
                                                    'cost_details','profit_split','sponsorships']) g where (perms->>g)::boolean);
  out := jsonb_build_object('events', coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.id, 'title', coalesce(e.event_type || ': ', '') || e.theme, 'city', c.name, 'country_code', c.country_code,
      'date', (e.starts_at at time zone e.timezone)::date, 'month', d.month, 'currency', d.currency,
      'has_taken_place', e.starts_at is not null and e.starts_at <= now()) || public.partner_mask(d.f, perms)
      order by d.month, e.starts_at nulls last, e.id)
    from jsonb_to_recordset(evs) d(id uuid, month date, currency text, f jsonb)
    join public.events e on e.id = d.id join public.cities c on c.id = e.city_id), '[]'));
  if any_figures then
    out := out || jsonb_build_object(
      'totals_by_month', coalesce((select jsonb_agg(jsonb_build_object('month', m.month, 'currency', m.currency)
          || public.partner_mask(public.partner_sum_figures(m.figs), perms) order by m.month, m.currency)
        from (select d.month, d.currency, jsonb_agg(d.f) figs from jsonb_to_recordset(evs) d(month date, currency text, f jsonb)
               group by d.month, d.currency) m), '[]'),
      'totals_to_date', coalesce((select jsonb_agg(jsonb_build_object('currency', m.currency)
          || public.partner_mask(public.partner_sum_figures(m.figs), perms) order by m.currency)
        from (select d.currency, jsonb_agg(d.f) figs from jsonb_to_recordset(evs) d(currency text, f jsonb)
               group by d.currency) m), '[]'));
  end if;
  -- Regional items (not tied to one event), per currency.
  if (perms->>'cost_details')::boolean or (perms->>'sponsorships')::boolean or (perms->>'profit_split')::boolean then
    out := out || jsonb_build_object('regional', coalesce((select jsonb_agg(jsonb_build_object('currency', cu) || public.partner_mask(jsonb_build_object(
        'approved_shared_costs_cents', rc, 'sponsorships_cents', rs,
        'distributable_profit_cents', rs - rc, 'partner_share_cents', rps - rpc, 'hq_share_cents', (rs - rc) - (rps - rpc)), perms) order by cu)
      from (select cu,
              coalesce((select sum(amount_cents) from public.partner_costs where assignment_id = a and event_id is null and cost_type = 'shared' and status = 'approved' and currency = cu), 0) rc,
              coalesce((select sum(amount_cents / 2) from public.partner_costs where assignment_id = a and event_id is null and cost_type = 'shared' and status = 'approved' and currency = cu), 0) rpc,
              coalesce((select sum(amount_cents) from public.partner_sponsorships where assignment_id = a and event_id is null and currency = cu), 0) rs,
              coalesce((select sum(amount_cents / 2) from public.partner_sponsorships where assignment_id = a and event_id is null and currency = cu), 0) rps
            from (select currency cu from public.partner_costs where assignment_id = a and event_id is null and cost_type = 'shared' and status = 'approved'
                  union select currency from public.partner_sponsorships where assignment_id = a and event_id is null) z) r), '[]'));
  end if;
  if (perms->>'sponsorships')::boolean then
    out := out || jsonb_build_object('sponsorships', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'sponsor', s.sponsor_name,
        'event', coalesce(public.partner_event_label(s.event_id), 'Regional'), 'amount_cents', s.amount_cents, 'currency', s.currency,
        'partner_share_cents', s.amount_cents / 2, 'received_on', s.received_on) order by s.created_at desc)
      from public.partner_sponsorships s where s.assignment_id = a
       and (s.event_id is null or s.event_id in (select public.partner_event_ids(a)))), '[]'));
  end if;
  if (perms->>'payouts')::boolean then
    out := out || jsonb_build_object('payouts', public.partner_payouts_json(a, false));
  end if;
  return out;
end $$;

-- Costs the partner may see: their assigned events and regional costs; shared costs and their own individual costs;
-- never drafts or HQ's individual costs. Needs 'cost_details'.
create or replace function public.partner_costs_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a uuid; can_decide boolean;
begin
  a := public.partner_current_assignment();
  if a is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not public.partner_has(a, 'cost_details') then raise exception 'Cost details aren''t shared with you' using errcode = '42501'; end if;
  can_decide := public.partner_has(a, 'cost_approvals');
  return coalesce((select jsonb_agg(public.partner_cost_json(c) - 'assignment_id' - 'settled'
      || jsonb_build_object('can_decide', can_decide and c.status = 'pending' and c.submitted_by is distinct from auth.uid()
                              and c.created_by is distinct from auth.uid(),
                            'receipt_path', c.receipt_path)
      order by (c.status = 'pending') desc, c.submitted_at desc nulls last)
    from public.partner_costs c
   where c.assignment_id = a and c.status <> 'draft'
     and (c.cost_type = 'shared' or c.incurred_by = 'partner')
     and (c.event_id is null or c.event_id in (select public.partner_event_ids(a)))), '[]');
end $$;

-- The partner's only write: approve or reject a pending shared cost (needs 'cost_approvals'; never their own).
create or replace function public.partner_decide_cost(p_cost uuid, p_approve boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a uuid; c record; before jsonb; after jsonb; sub jsonb;
begin
  a := public.partner_current_assignment();
  if a is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not public.partner_has(a, 'cost_approvals') then raise exception 'You don''t have permission to approve costs' using errcode = '42501'; end if;
  select * into c from public.partner_costs where id = p_cost and assignment_id = a for update;
  if not found or (c.event_id is not null and c.event_id not in (select public.partner_event_ids(a))) then
    raise exception 'Cost not found' using errcode = '22023';
  end if;
  if c.status <> 'pending' then raise exception 'This cost isn''t waiting for approval' using errcode = '22023'; end if;
  if auth.uid() in (c.submitted_by, c.created_by, c.updated_by) then
    raise exception 'You can''t approve or reject a cost you submitted' using errcode = '42501';
  end if;
  if p_approve is null then raise exception 'Choose approve or reject' using errcode = '22023'; end if;
  if not p_approve and char_length(trim(coalesce(p_reason, ''))) < 2 then raise exception 'Give a reason for rejecting the cost' using errcode = '22023'; end if;
  before := public.partner_cost_snapshot(p_cost);
  update public.partner_costs set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
    rejection_reason = case when p_approve then null else left(trim(p_reason), 500) end
   where id = p_cost;
  after := public.partner_cost_snapshot(p_cost);
  perform public.partner_cost_version(p_cost, case when p_approve then 'approved' else 'rejected' end, after);
  perform public.partner_audit(case when p_approve then 'partner_cost_approved' else 'partner_cost_rejected' end,
    'partner_costs', p_cost::text, a, before, after);
  sub := public.partner_person(c.submitted_by);
  if coalesce(sub->>'email', '') <> '' then
    perform public.enqueue_email('partner_cost_decided:' || c.id || ':' || c.version, sub->>'email', 'partner_cost_decided',
      jsonb_build_object('name', sub->>'name', 'decision', case when p_approve then 'approved' else 'rejected' end,
        'reason', case when p_approve then null else left(trim(p_reason), 500) end, 'amount_cents', c.amount_cents, 'currency', c.currency,
        'description', c.description, 'event', coalesce(public.partner_event_label(c.event_id), 'Regional (not tied to one event)'),
        'partner', public.partner_person(auth.uid())->>'name'));
  end if;
  return jsonb_build_object('id', p_cost, 'status', after->>'status');
end $$;

-- ---------- 8. receipts: private bucket ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('partner-receipts', 'partner-receipts', false, 10485760, array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- Storage policies run with the caller's rights, so this small definer function answers for one object name.
-- Super admins, or the assigned partner who may see that cost (same rules as partner_costs_list()).
create or replace function public.can_read_partner_receipt(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare cid uuid; c record; a uuid;
begin
  if public.is_super_admin() then return true; end if;
  a := public.partner_current_assignment();
  if a is null or not public.partner_has(a, 'cost_details') then return false; end if;
  begin cid := (storage.foldername(p_name))[1]::uuid; exception when others then return false; end;
  select * into c from public.partner_costs where id = cid and assignment_id = a and receipt_path = p_name;
  if not found or c.status = 'draft' or (c.cost_type = 'individual' and c.incurred_by <> 'partner') then return false; end if;
  return c.event_id is null or c.event_id in (select public.partner_event_ids(a));
end $$;

create or replace function public.can_upload_partner_receipt(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare cid uuid;
begin
  if not public.is_super_admin() then return false; end if;
  begin cid := (storage.foldername(p_name))[1]::uuid; exception when others then return false; end;
  return exists (select 1 from public.partner_costs where id = cid);
end $$;

create policy partner_receipts_select on storage.objects for select to authenticated
  using (bucket_id = 'partner-receipts' and public.can_read_partner_receipt(name));
create policy partner_receipts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'partner-receipts' and public.can_upload_partner_receipt(name));
create policy partner_receipts_delete on storage.objects for delete to authenticated
  using (bucket_id = 'partner-receipts' and public.is_super_admin());

-- ---------- 9. Stripe webhook (service role): fee currency and exchange rate, dispute fees ----------
create or replace function public.record_payment_fee_details(p_session text, p_fee_currency text, p_exchange_rate numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.payments set fee_currency = nullif(lower(p_fee_currency), ''),
    fee_exchange_rate = case when p_exchange_rate > 0 then p_exchange_rate end
   where stripe_session_id = p_session;
end $$;

create or replace function public.record_dispute_fee(p_dispute text, p_fee int, p_fee_currency text, p_exchange_rate numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.payment_disputes set fee_cents = p_fee, fee_currency = nullif(lower(p_fee_currency), ''),
    fee_exchange_rate = case when p_exchange_rate > 0 then p_exchange_rate end
   where stripe_dispute_id = p_dispute;
end $$;

-- ---------- 10. emails ----------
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
   'affiliate_status_changed',
   'partner_cost_pending','partner_cost_decided'));

-- ---------- 11. privileges ----------
-- Internal helpers: nobody calls them through the API.
revoke all on function public.partner_state(timestamptz,date,date), public.partner_current_assignment(), public.partner_event_ids(uuid),
  public.partner_perms(uuid), public.partner_has(uuid,text), public.partner_mask(jsonb,jsonb),
  public.partner_fee_in(int,text,numeric,text), public.partner_event_figures(uuid), public.partner_event_label(uuid),
  public.partner_person(uuid), public.partner_audit(text,text,text,uuid,jsonb,jsonb), public.partner_assignment_row(uuid),
  public.partner_open(uuid), public.partner_event_owner(uuid,uuid), public.partner_cost_snapshot(uuid),
  public.partner_cost_version(uuid,text,jsonb), public.partner_queue_cost_pending(uuid), public.partner_cost_json(public.partner_costs),
  public.partner_payout_preview(uuid,uuid,text), public.partner_payouts_json(uuid,boolean), public.partner_sum_figures(jsonb), public.events_guard_finance(),
  public.record_payment_fee_details(text,text,numeric), public.record_dispute_fee(text,int,text,numeric)
  from public, anon, authenticated;
grant execute on function public.record_payment_fee_details(text,text,numeric), public.record_dispute_fee(text,int,text,numeric) to service_role;
-- Signed-in callers: each function checks the caller itself (is_admin(), super administrator, or the active partner).
revoke all on function public.admin_partner_candidates(text), public.admin_assign_partner(uuid,date,date),
  public.admin_update_partner_dates(uuid,date,date), public.admin_revoke_partner(uuid,text), public.admin_set_partner_location(uuid,uuid,boolean),
  public.admin_set_partner_event_access(uuid,uuid,text), public.admin_set_partner_permissions(uuid,jsonb),
  public.admin_apply_partner_preset(uuid,text), public.admin_partners(), public.admin_partner_audit(uuid,int),
  public.admin_set_event_finance(uuid,text,int),
  public.admin_save_partner_cost(uuid,uuid,uuid,int,text,text,text,text,text,boolean), public.admin_delete_partner_cost(uuid),
  public.admin_set_partner_cost_receipt(uuid,text), public.admin_partner_costs(text,uuid,uuid), public.admin_partner_cost_versions(uuid),
  public.admin_save_partner_sponsorship(uuid,uuid,uuid,text,int,text,date,text), public.admin_delete_partner_sponsorship(uuid),
  public.admin_create_partner_payout(uuid,uuid,text), public.admin_mark_partner_payout_paid(uuid,date,text), public.admin_partner_finance(uuid),
  public.my_partner_access(), public.partner_me(), public.partner_dashboard(), public.partner_costs_list(),
  public.partner_decide_cost(uuid,boolean,text), public.can_read_partner_receipt(text), public.can_upload_partner_receipt(text)
  from public, anon;
grant execute on function public.admin_partner_candidates(text), public.admin_assign_partner(uuid,date,date),
  public.admin_update_partner_dates(uuid,date,date), public.admin_revoke_partner(uuid,text), public.admin_set_partner_location(uuid,uuid,boolean),
  public.admin_set_partner_event_access(uuid,uuid,text), public.admin_set_partner_permissions(uuid,jsonb),
  public.admin_apply_partner_preset(uuid,text), public.admin_partners(), public.admin_partner_audit(uuid,int),
  public.admin_set_event_finance(uuid,text,int),
  public.admin_save_partner_cost(uuid,uuid,uuid,int,text,text,text,text,text,boolean), public.admin_delete_partner_cost(uuid),
  public.admin_set_partner_cost_receipt(uuid,text), public.admin_partner_costs(text,uuid,uuid), public.admin_partner_cost_versions(uuid),
  public.admin_save_partner_sponsorship(uuid,uuid,uuid,text,int,text,date,text), public.admin_delete_partner_sponsorship(uuid),
  public.admin_create_partner_payout(uuid,uuid,text), public.admin_mark_partner_payout_paid(uuid,date,text), public.admin_partner_finance(uuid),
  public.my_partner_access(), public.partner_me(), public.partner_dashboard(), public.partner_costs_list(),
  public.partner_decide_cost(uuid,boolean,text), public.can_read_partner_receipt(text), public.can_upload_partner_receipt(text)
  to authenticated;
