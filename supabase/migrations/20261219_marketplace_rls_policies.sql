-- Migration: 20261219_marketplace_rls_policies
-- Description: Add RLS policies, column-level grants, and indexes for the property marketplace.
-- This migration replaces the existing property_submissions policies and grants
-- with the final state required for features A–E of the property marketplace.
--
-- IMPORTANT:
-- - Run this migration against the Supabase project SQL Editor using a service_role key.
-- - The migration is idempotent where possible (uses "if not exists" / "drop policy if exists").
-- - Review the "Down" section before running; it reverts the Up changes.
-- - Do not run destructive SQL on production until the feature branch is approved and merged.

-- +migrate Up
-- Drop old policies (if any) to ensure a clean state.
drop policy if exists "Public can submit pending properties" on public.property_submissions;
drop policy if exists "Owners and admins read property submissions" on public.property_submissions;
drop policy if exists "Admins review property submissions" on public.property_submissions;

-- Grant column-level SELECT to anon for approved listings only (public listings).
-- Private user data (submitted_by, admin_note, reviewed_at, reviewed_by) are excluded.
grant select (title, purpose, property_type, area, price, size, contact_number, status, created_at) on public.property_submissions to anon;

-- Grant column-level INSERT to authenticated users (includes submitted_by and status).
-- The RLS policy "Users can insert their own pending submissions" will enforce that
-- status is always 'pending' and submitted_by matches the authenticated user.
grant insert (submitted_by, title, purpose, property_type, area, price, size, contact_number, status) on public.property_submissions to authenticated;

-- Grant column-level UPDATE to authenticated users.
-- Both owner-update (pending submissions) and admin-review updates are covered;
-- the respective RLS policies enforce which rows and which values are allowed.
grant update (title, purpose, property_type, area, price, size, contact_number, status, admin_note, reviewed_at, reviewed_by) on public.property_submissions to authenticated;

-- Create RLS policies for the property marketplace.

--
-- 1. Users can insert their own pending submissions.
--    Only authenticated users may insert; status must be 'pending' and submitted_by
--    must match the current user's ID. Unauthenticated inserts are blocked because
--    the grant is to authenticated only (B.8: Prevent unauthenticated or invalid submissions).
create policy "Users can insert their own pending submissions"
  on public.property_submissions
  for insert
  to authenticated
  with check (status = 'pending' AND submitted_by = (select auth.uid()));

--
-- 2. Public can view approved listings only.
--    Anonymous users may select rows where status = 'approved'. Private columns
--    (submitted_by, admin_note, reviewed_at, reviewed_by) are excluded by the
--    column-level SELECT grant above (E.1: Show only approved properties publicly;
--    E.4: Keep private user data hidden from public listing queries).
create policy "Public can view approved listings"
  on public.property_submissions
  for select
  to anon
  using (status = 'approved');

--
-- 3. Owners view their own submissions; admins view all.
--    This policy is preserved from the existing schema; its definition (using clause)
--    remains correct for the new architecture.
create policy "Owners and admins read property submissions"
  on public.property_submissions
  for select
  to authenticated
  using (submitted_by = (select auth.uid()) OR (select public.is_site_admin()));

--
-- 4. Owners can update their own pending submissions.
--    Only the owner of a pending submission may update it; the RLS check ensures
--    status stays 'pending' and submitted_by matches the authenticated user (C.3:
--    Allow users to edit their own pending submissions if supported by the current design).
create policy "Owners can update their own pending submissions"
  on public.property_submissions
  for update
  to authenticated
  using (submitted_by = (select auth.uid()) AND status = 'pending')
  with check (submitted_by = (select auth.uid()) AND status = 'pending');

--
-- 5. Admins can review submissions.
--    Authorized admins (verified via the is_site_admin() function) may update
--    status, admin_note, reviewed_at, and reviewed_by (D.3: Allow an authorized admin
--    to approve or reject a submission; D.4: Store reviewer, review time, and rejection
--    reason where appropriate).
create policy "Admins review property submissions"
  on public.property_submissions
  for update
  to authenticated
  using ((select public.is_site_admin()))
  with check ((select public.is_site_admin()));

--
-- Add indexes for query performance on frequently filtered columns.
create index if not exists property_submissions_submitted_by_idx
  on public.property_submissions (submitted_by);
create index if not exists property_submissions_status_idx
  on public.property_submissions (status);
create index if not exists property_submissions_created_at_idx
  on public.property_submissions (created_at desc);

-- +migrate Down
-- Revert the migrate Up changes.

drop policy if exists "Users can insert their own pending submissions" on public.property_submissions;
drop policy if exists "Public can view approved listings" on public.property_submissions;
drop policy if exists "Owners and admins read property submissions" on public.property_submissions;
drop policy if exists "Owners can update their own pending submissions" on public.property_submissions;
drop policy if exists "Admins review property submissions" on public.property_submissions;

revoke select (title, purpose, property_type, area, price, size, contact_number, status, created_at) on public.property_submissions from anon;
revoke insert (submitted_by, title, purpose, property_type, area, price, size, contact_number, status) on public.property_submissions from authenticated;
revoke update (title, purpose, property_type, area, price, size, contact_number, status, admin_note, reviewed_at, reviewed_by) on public.property_submissions from authenticated;

drop index if exists property_submissions_submitted_by_idx on public.property_submissions;
drop index if exists property_submissions_status_idx on public.property_submissions;
drop index if exists property_submissions_created_at_idx on public.property_submissions;
