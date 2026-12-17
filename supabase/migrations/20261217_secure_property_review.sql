begin;

alter table public.property_submissions
  add column if not exists submitted_by uuid references auth.users (id) on delete set null,
  add column if not exists status text not null default 'pending',
  add column if not exists admin_note text,
  add column if not exists rejection_reason text,
  add column if not exists reviewed_by uuid references auth.users (id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists approved_by uuid references auth.users (id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists archived_at timestamptz,
  add column if not exists description text,
  add column if not exists image_url text;

update public.property_submissions
set status = 'pending'
where status is null;

update public.property_submissions
set updated_at = coalesce(created_at, now())
where updated_at is null;

alter table public.property_submissions
  alter column status set default 'pending',
  alter column status set not null,
  alter column updated_at set default now(),
  alter column updated_at set not null;

alter table public.property_submissions
  drop constraint if exists property_submissions_status_check;

alter table public.property_submissions
  add constraint property_submissions_status_check
  check (status in ('pending', 'approved', 'rejected', 'archived'));

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.submission_audit_log (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null,
  action text not null check (
    action in ('approved', 'rejected', 'edited', 'deleted', 'created', 'archived')
  ),
  administrator_id uuid,
  created_at timestamptz not null default now(),
  reason text,
  details jsonb
);

create index if not exists submission_audit_log_submission_created_idx
  on public.submission_audit_log (submission_id, created_at desc);

alter table public.property_submissions enable row level security;
alter table public.admin_users enable row level security;
alter table public.submission_audit_log enable row level security;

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

drop policy if exists "Public can submit pending properties"
  on public.property_submissions;
drop policy if exists "Authenticated users submit own pending properties"
  on public.property_submissions;
drop policy if exists "Owners and admins read property submissions"
  on public.property_submissions;
drop policy if exists "Public can read approved properties"
  on public.property_submissions;
drop policy if exists "Admins review property submissions"
  on public.property_submissions;
drop policy if exists "Administrators read submission audit log"
  on public.submission_audit_log;

revoke all on public.property_submissions from public, anon, authenticated;
grant insert (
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
  status
) on public.property_submissions to authenticated;
grant select on public.property_submissions to authenticated;
grant select (
  id,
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
  created_at,
  updated_at,
  approved_at
) on public.property_submissions to anon;

revoke all on public.admin_users from public, anon, authenticated;
revoke all on public.submission_audit_log from public, anon, authenticated;
grant select on public.submission_audit_log to authenticated;

create policy "Authenticated users submit own pending properties"
  on public.property_submissions
  for insert
  to authenticated
  with check (
    status = 'pending'
    and submitted_by = (select auth.uid())
  );

create policy "Owners and admins read property submissions"
  on public.property_submissions
  for select
  to authenticated
  using (
    submitted_by = (select auth.uid())
    or (select public.is_site_admin())
  );

create policy "Public can read approved properties"
  on public.property_submissions
  for select
  to anon, authenticated
  using (status = 'approved');

create policy "Administrators read submission audit log"
  on public.submission_audit_log
  for select
  to authenticated
  using ((select public.is_site_admin()));

create or replace function public.set_property_submission_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists property_submissions_set_updated_at
  on public.property_submissions;

create trigger property_submissions_set_updated_at
before update on public.property_submissions
for each row execute function public.set_property_submission_updated_at();

create or replace function public.admin_review_property_submission(
  p_submission_id uuid,
  p_status text,
  p_rejection_reason text default null
)
returns public.property_submissions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid := auth.uid();
  v_submission public.property_submissions;
begin
  if v_admin_id is null or not public.is_site_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_status not in ('approved', 'rejected') then
    raise exception 'Invalid review status' using errcode = '22023';
  end if;
  if p_rejection_reason is not null and length(p_rejection_reason) > 500 then
    raise exception 'Rejection reason is too long' using errcode = '22023';
  end if;

  update public.property_submissions
  set status = p_status,
      admin_note = nullif(trim(p_rejection_reason), ''),
      rejection_reason = case when p_status = 'rejected' then nullif(trim(p_rejection_reason), '') else null end,
      reviewed_by = v_admin_id,
      reviewed_at = now(),
      approved_by = case when p_status = 'approved' then v_admin_id else null end,
      approved_at = case when p_status = 'approved' then now() else null end,
      archived_at = null
  where id = p_submission_id
    and status in ('pending', 'rejected', 'archived')
  returning * into v_submission;

  if not found then
    raise exception 'Submission does not exist or has already been approved' using errcode = '40001';
  end if;

  insert into public.submission_audit_log (
    submission_id, action, administrator_id, reason
  ) values (
    p_submission_id, p_status, v_admin_id, nullif(trim(p_rejection_reason), '')
  );

  return v_submission;
end;
$$;

create or replace function public.admin_update_property_submission(
  p_submission_id uuid,
  p_fields jsonb
)
returns public.property_submissions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid := auth.uid();
  v_submission public.property_submissions;
begin
  if v_admin_id is null or not public.is_site_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'Property fields must be an object' using errcode = '22023';
  end if;
  if p_fields - array[
    'title', 'purpose', 'property_type', 'area', 'price', 'size',
    'contact_number', 'description', 'image_url'
  ] <> '{}'::jsonb then
    raise exception 'Unsupported property field' using errcode = '22023';
  end if;

  update public.property_submissions
  set title = case when p_fields ? 'title' then p_fields->>'title' else title end,
      purpose = case when p_fields ? 'purpose' then p_fields->>'purpose' else purpose end,
      property_type = case when p_fields ? 'property_type' then p_fields->>'property_type' else property_type end,
      area = case when p_fields ? 'area' then p_fields->>'area' else area end,
      price = case when p_fields ? 'price' then (p_fields->>'price')::numeric else price end,
      size = case when p_fields ? 'size' then p_fields->>'size' else size end,
      contact_number = case when p_fields ? 'contact_number' then p_fields->>'contact_number' else contact_number end,
      description = case when p_fields ? 'description' then nullif(p_fields->>'description', '') else description end,
      image_url = case when p_fields ? 'image_url' then nullif(p_fields->>'image_url', '') else image_url end
  where id = p_submission_id
  returning * into v_submission;

  if not found then
    raise exception 'Submission not found' using errcode = 'P0002';
  end if;

  insert into public.submission_audit_log (
    submission_id, action, administrator_id, details
  ) values (
    p_submission_id, 'edited', v_admin_id, p_fields
  );
  return v_submission;
end;
$$;

create or replace function public.admin_create_property_post(p_fields jsonb)
returns public.property_submissions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid := auth.uid();
  v_submission public.property_submissions;
begin
  if v_admin_id is null or not public.is_site_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  insert into public.property_submissions (
    submitted_by, title, purpose, property_type, area, price, size,
    contact_number, description, image_url, status, approved_by, approved_at
  ) values (
    null,
    p_fields->>'title',
    p_fields->>'purpose',
    p_fields->>'property_type',
    p_fields->>'area',
    (p_fields->>'price')::numeric,
    p_fields->>'size',
    p_fields->>'contact_number',
    nullif(p_fields->>'description', ''),
    nullif(p_fields->>'image_url', ''),
    'approved',
    v_admin_id,
    now()
  )
  returning * into v_submission;

  insert into public.submission_audit_log (
    submission_id, action, administrator_id
  ) values (
    v_submission.id, 'created', v_admin_id
  );
  return v_submission;
end;
$$;

create or replace function public.admin_archive_property_post(p_submission_id uuid)
returns public.property_submissions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid := auth.uid();
  v_submission public.property_submissions;
begin
  if v_admin_id is null or not public.is_site_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  update public.property_submissions
  set status = 'archived', archived_at = now()
  where id = p_submission_id and status = 'approved'
  returning * into v_submission;

  if not found then
    raise exception 'Approved post not found or already archived' using errcode = '40001';
  end if;

  insert into public.submission_audit_log (
    submission_id, action, administrator_id
  ) values (
    p_submission_id, 'archived', v_admin_id
  );
  return v_submission;
end;
$$;

create or replace function public.admin_delete_property_submission(p_submission_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid := auth.uid();
begin
  if v_admin_id is null or not public.is_site_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.property_submissions where id = p_submission_id
  ) then
    raise exception 'Submission not found' using errcode = 'P0002';
  end if;

  insert into public.submission_audit_log (
    submission_id, action, administrator_id
  ) values (
    p_submission_id, 'deleted', v_admin_id
  );
  delete from public.property_submissions where id = p_submission_id;
end;
$$;

revoke all on function public.admin_review_property_submission(uuid, text, text) from public, anon;
revoke all on function public.admin_update_property_submission(uuid, jsonb) from public, anon;
revoke all on function public.admin_create_property_post(jsonb) from public, anon;
revoke all on function public.admin_archive_property_post(uuid) from public, anon;
revoke all on function public.admin_delete_property_submission(uuid) from public, anon;
grant execute on function public.admin_review_property_submission(uuid, text, text) to authenticated;
grant execute on function public.admin_update_property_submission(uuid, jsonb) to authenticated;
grant execute on function public.admin_create_property_post(jsonb) to authenticated;
grant execute on function public.admin_archive_property_post(uuid) to authenticated;
grant execute on function public.admin_delete_property_submission(uuid) to authenticated;

commit;
