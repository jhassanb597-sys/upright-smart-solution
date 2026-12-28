create table if not exists public.property_submissions (
  id uuid primary key default gen_random_uuid(),
  submitted_by uuid references auth.users (id) on delete set null,
  title text not null default 'Untitled property',
  purpose text not null default 'sell',
  property_type text not null default '',
  area text not null default '',
  price numeric not null default 0,
  size text not null default '',
  contact_number text not null default '',
  description text,
  image_url text,
  status text not null default 'pending',
  admin_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null,
  legacy_submission_id uuid
);

alter table public.property_submissions
  add column if not exists submitted_by uuid references auth.users (id) on delete set null,
  add column if not exists title text not null default 'Untitled property',
  add column if not exists purpose text not null default 'sell',
  add column if not exists property_type text not null default '',
  add column if not exists area text not null default '',
  add column if not exists price numeric not null default 0,
  add column if not exists size text not null default '',
  add column if not exists contact_number text not null default '',
  add column if not exists description text,
  add column if not exists image_url text,
  add column if not exists status text not null default 'pending',
  add column if not exists admin_note text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references auth.users (id) on delete set null,
  add column if not exists legacy_submission_id uuid;

update public.property_submissions
set status = 'pending'
where status is null;

update public.property_submissions
set created_at = now()
where created_at is null;

alter table public.property_submissions
  alter column status set default 'pending',
  alter column created_at set default now();

create unique index if not exists property_submissions_legacy_submission_id_key
  on public.property_submissions (legacy_submission_id);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.property_submissions enable row level security;
alter table public.admin_users enable row level security;
revoke all on public.admin_users from public, anon, authenticated;

create or replace function public.is_site_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_users
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_site_admin() from public, anon;
 grant execute on function public.is_site_admin() to authenticated;

-- Approved property submissions view (public read path)
create view public.approved_property_submissions
with (security_invoker = false) as
select
  id,
  title,
  purpose,
  property_type,
  area,
  price,
  size,
  description,
  image_url,
  contact_number,
  created_at
from public.property_submissions
where status = 'approved';

grant select on public.approved_property_submissions to anon;
grant select on public.approved_property_submissions to authenticated;

-- ============================================================================
-- property_review_private schema: admin check helper + admin review RPC
-- ============================================================================
create schema if not exists property_review_private;

create or replace function property_review_private.is_property_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_users
    where user_id = (select auth.uid())
  );
$$;

revoke all on function property_review_private.is_property_admin() from public, anon;
grant execute on function property_review_private.is_property_admin() to authenticated;

-- Admin review RPC (SECURITY DEFINER). Sets status, admin_note, reviewed_at,
-- reviewed_by atomically. Only callable by admins.
create or replace function public.admin_review_property_submission(
  p_submission_id uuid,
  p_status text,
  p_admin_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('approved', 'rejected') then
    raise exception 'p_status must be approved or rejected';
  end if;

  if not exists (
    select 1 from public.admin_users where user_id = (select auth.uid())
  ) then
    raise exception 'Only admins can review submissions';
  end if;

  update public.property_submissions
  set status = p_status,
      admin_note = p_admin_note,
      reviewed_at = now(),
      reviewed_by = (select auth.uid())
  where id = p_submission_id;

  if not found then
    raise exception 'Submission not found';
  end if;
end;
$$;

revoke all on function public.admin_review_property_submission(uuid, text, text) from public, anon;
grant execute on function public.admin_review_property_submission(uuid, text, text) to authenticated;

do $$
declare
  existing_policy record;
begin
  for existing_policy in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'property_submissions'
  loop
    execute format(
      'drop policy %I on public.property_submissions',
      existing_policy.policyname
    );
  end loop;
end
$$;

-- ============================================================================
-- Secure marketplace grants (mirrors migrations/002_public_read_approved_and_user_edit_pending.sql)
-- ============================================================================
-- Anonymous users have ZERO access to public.property_submissions.
-- Public listing data is served ONLY through the
-- approved_property_submissions view (approved rows, public columns).
-- Authenticated users can insert/read/update their own pending submissions.
-- Review fields (status, admin_note, reviewed_at, reviewed_by) are only
-- settable through the admin_review_property_submission() SECURITY DEFINER RPC.
revoke all on public.property_submissions from public, anon, authenticated;

-- INSERT: users submit their own listings. RLS additionally forces
-- submitted_by = auth.uid() and status = 'pending' on every insert.
grant insert (
  title,
  purpose,
  property_type,
  area,
  price,
  size,
  contact_number,
  submitted_by,
  status
) on public.property_submissions to authenticated;

-- SELECT: users read their own submissions; admins read all (RLS policies).
grant select (
  id,
  submitted_by,
  title,
  purpose,
  property_type,
  area,
  price,
  size,
  contact_number,
  status,
  admin_note,
  created_at,
  reviewed_at,
  reviewed_by
) on public.property_submissions to authenticated;

-- UPDATE: users can edit ONLY the non-admin fields of their own pending
-- submissions. There is deliberately NO update grant on status, admin_note,
-- reviewed_at, reviewed_by for the authenticated role.
grant update (
  title,
  purpose,
  property_type,
  area,
  price,
  size,
  contact_number,
  description,
  image_url
) on public.property_submissions to authenticated;

-- Authenticated users can insert only their own pending submissions.
create policy "Authenticated users can insert own pending submissions"
  on public.property_submissions
  for insert
  to authenticated
  with check (
    submitted_by = (select auth.uid())
    and status = 'pending'
  );

-- Users can read only their own submissions.
create policy "Users can read their own submissions"
  on public.property_submissions
  for select
  to authenticated
  using (submitted_by = (select auth.uid()));

-- Users can update only their own pending submissions.
create policy "Users can update own pending submissions"
  on public.property_submissions
  for update
  to authenticated
  using (
    submitted_by = (select auth.uid())
    and status = 'pending'
  )
  with check (
    submitted_by = (select auth.uid())
    and status = 'pending'
  );

-- Admins can read all submissions.
create policy "Admins can read all submissions"
  on public.property_submissions
  for select
  to authenticated
  using ((select property_review_private.is_property_admin()));

-- Admins can update submissions directly (review fields still go through the RPC).
create policy "Admins can review submissions"
  on public.property_submissions
  for update
  to authenticated
  using ((select property_review_private.is_property_admin()))
  with check ((select property_review_private.is_property_admin()));

-- NOTE: anon has no policy at all on property_submissions: every anonymous
-- API request is denied at the privilege layer (no grants to anon).

create index if not exists property_submissions_submitted_by_idx
  on public.property_submissions (submitted_by);
create index if not exists property_submissions_status_idx
  on public.property_submissions (status);
create index if not exists property_submissions_created_at_idx
  on public.property_submissions (created_at desc);

create table if not exists public.favorite_properties (
  user_id uuid not null references auth.users (id) on delete cascade,
  property_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, property_id)
);

alter table public.favorite_properties enable row level security;
grant select, insert, delete on public.favorite_properties to authenticated;

drop policy if exists "Users manage their own favorites" on public.favorite_properties;
create policy "Users manage their own favorites"
  on public.favorite_properties
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

do $$
begin
  if to_regclass('public.user_property_submissions') is not null then
    execute $migration$
      insert into public.property_submissions (
        legacy_submission_id,
        submitted_by,
        title,
        purpose,
        property_type,
        area,
        price,
        size,
        contact_number,
        status,
        admin_note,
        created_at,
        reviewed_at,
        reviewed_by
      )
      select
        old.id,
        old.submitted_by,
        old.title,
        old.purpose,
        old.property_type,
        old.area,
        old.price,
        old.size,
        old.contact_number,
        old.status,
        old.admin_note,
        old.created_at,
        old.reviewed_at,
        old.reviewed_by
      from public.user_property_submissions as old
      on conflict (legacy_submission_id) do nothing
    $migration$;
  end if;
end
$$;
