-- Migration: 20261219_marketplace_rls_policies
-- Description: Add RLS policies, column-level grants, view, and admin review RPC
-- for the property marketplace. Matches the live Supabase database schema.
--
-- Security model:
--   1. Anonymous users have ZERO access to public.property_submissions.
--      Public listing data is served ONLY through the
--      approved_property_submissions view (approved rows, public columns).
--   2. Authenticated users can insert/read/update only their own pending
--      submissions (RLS). They can NEVER set admin review fields
--      (status, admin_note, reviewed_at, reviewed_by): the authenticated
--      role has no UPDATE privilege on those columns, so RLS is not even
--      needed to protect them.
--   3. Admin status checks use property_review_private.is_property_admin().
--      Approving/rejecting is done via public.admin_review_property_submission().
--   4. Public view columns: id, created_at, title, purpose, property_type,
--      area, price (numeric), size, description, image_url, contact_number.

-- ============================================================================
-- 0. Ensure base columns exist (price now numeric, plus description, image_url)
-- ============================================================================
alter table public.property_submissions add column if not exists submitted_by uuid references auth.users (id) on delete set null;
alter table public.property_submissions add column if not exists title text not null default 'Untitled property';
alter table public.property_submissions add column if not exists purpose text not null default 'sell';
alter table public.property_submissions add column if not exists property_type text not null default '';
alter table public.property_submissions add column if not exists area text not null default '';
alter table public.property_submissions add column if not exists price numeric not null default 0;
alter table public.property_submissions add column if not exists size text not null default '';
alter table public.property_submissions add column if not exists contact_number text not null default '';
alter table public.property_submissions add column if not exists description text;
alter table public.property_submissions add column if not exists image_url text;
alter table public.property_submissions add column if not exists status text not null default 'pending';
alter table public.property_submissions add column if not exists admin_note text;
alter table public.property_submissions add column if not exists created_at timestamptz not null default now();
alter table public.property_submissions add column if not exists reviewed_at timestamptz;
alter table public.property_submissions add column if not exists reviewed_by uuid references auth.users (id) on delete set null;
alter table public.property_submissions add column if not exists legacy_submission_id uuid;

-- ============================================================================
-- 1. Ensure admin_users table exists
-- ============================================================================
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- 2. Revoke all table privileges from API roles (reset)
-- ============================================================================
revoke all on public.property_submissions from public, anon, authenticated;

-- ============================================================================
-- 3. Column-level grants to authenticated users only
-- ============================================================================
-- INSERT: users submit their own listings. RLS policy 5a additionally forces
-- submitted_by = auth.uid() and status = 'pending' on every insert.
grant insert (
  title,
  purpose,
  property_type,
  area,
  price,
  size,
  contact_number,
  description,
  image_url,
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
  description,
  image_url,
  status,
  admin_note,
  created_at,
  reviewed_at,
  reviewed_by
) on public.property_submissions to authenticated;

-- UPDATE: users can edit ONLY the non-admin content fields of their own
-- pending submissions. Deliberately NO update grant on status, admin_note,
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

-- ============================================================================
-- 4. Drop all existing RLS policies on the base table (idempotent)
-- ============================================================================
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public' and tablename = 'property_submissions'
  loop
    execute format('drop policy if exists %I on public.property_submissions', pol.policyname);
  end loop;
end
$$;

-- ============================================================================
-- 5. RLS policies
-- ============================================================================
alter table public.property_submissions enable row level security;

-- 5a. Authenticated users can insert only their own pending submissions.
create policy "Authenticated users can insert own pending submissions"
  on public.property_submissions
  for insert
  to authenticated
  with check (
    submitted_by = (select auth.uid())
    and status = 'pending'
  );

-- 5b. Users can read only their own submissions.
create policy "Users can read their own submissions"
  on public.property_submissions
  for select
  to authenticated
  using (submitted_by = (select auth.uid()));

-- 5c. Users can update only their own pending submissions.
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

-- 5d. Admins can read all submissions (uses property_review_private.is_property_admin()).
create policy "Admins can read all submissions"
  on public.property_submissions
  for select
  to authenticated
  using ((select property_review_private.is_property_admin()));

-- 5e. Admins can update submissions directly (review fields still go through the RPC).
create policy "Admins can review submissions"
  on public.property_submissions
  for update
  to authenticated
  using ((select property_review_private.is_property_admin()))
  with check ((select property_review_private.is_property_admin()));

-- NOTE: anon has no policy at all on property_submissions: every anonymous
-- API request is denied at the privilege layer (no INSERT/SELECT grants to anon).

-- ============================================================================
-- 6. property_review_private schema: admin check helper + admin review RPC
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

-- ============================================================================
-- 7. Safe public view (the ONLY anonymous read path)
-- ============================================================================
drop view if exists public.approved_property_submissions;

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
-- 8. Indexes
-- ============================================================================
create index if not exists property_submissions_submitted_by_idx
  on public.property_submissions (submitted_by);
create index if not exists property_submissions_status_idx
  on public.property_submissions (status);
create index if not exists property_submissions_created_at_idx
  on public.property_submissions (created_at desc);

-- ============================================================================
-- Down
-- ============================================================================
drop policy if exists "Authenticated users can insert own pending submissions" on public.property_submissions;
drop policy if exists "Users can read their own submissions" on public.property_submissions;
drop policy if exists "Users can update own pending submissions" on public.property_submissions;
drop policy if exists "Admins can read all submissions" on public.property_submissions;
drop policy if exists "Admins can review submissions" on public.property_submissions;

drop view if exists public.approved_property_submissions;
drop function if exists public.admin_review_property_submission(uuid, text, text);
drop schema if exists property_review_private;

revoke insert (title, purpose, property_type, area, price, size, contact_number, description, image_url, submitted_by, status) on public.property_submissions from authenticated;
revoke select (id, submitted_by, title, purpose, property_type, area, price, size, contact_number, description, image_url, status, admin_note, created_at, reviewed_at, reviewed_by) on public.property_submissions from authenticated;
revoke update (title, purpose, property_type, area, price, size, contact_number, description, image_url) on public.property_submissions from authenticated;

drop index if exists property_submissions_submitted_by_idx;
drop index if exists property_submissions_status_idx;
drop index if exists property_submissions_created_at_idx;
