create table if not exists public.property_submissions (
  id uuid primary key default gen_random_uuid(),
  submitted_by uuid references auth.users (id) on delete set null,
  title text not null default 'Untitled property',
  purpose text not null default 'sell',
  property_type text not null default '',
  area text not null default '',
  price text not null default '',
  size text not null default '',
  contact_number text not null default '',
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
  add column if not exists price text not null default '',
  add column if not exists size text not null default '',
  add column if not exists contact_number text not null default '',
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

revoke all on public.property_submissions from public, anon, authenticated;
-- Public (anon) users may read only approved listings and only non-private columns.
grant select (
  title,
  purpose,
  property_type,
  area,
  price,
  size,
  contact_number,
  status,
  created_at
) on public.property_submissions to anon;
grant select on public.property_submissions to authenticated;
grant insert (
  submitted_by,
  title,
  purpose,
  property_type,
  area,
  price,
  size,
  contact_number,
  status
) on public.property_submissions to authenticated;
grant update (
  title,
  purpose,
  property_type,
  area,
  price,
  size,
  contact_number,
  status,
  admin_note,
  reviewed_at,
  reviewed_by
) on public.property_submissions to authenticated;

create policy "Users can insert their own pending submissions"
  on public.property_submissions
  for insert
  to authenticated
  with check (
    status = 'pending'
    and submitted_by = (select auth.uid())
  );

create policy "Public can view approved listings"
  on public.property_submissions
  for select
  to anon
  using (status = 'approved');

create policy "Owners and admins read property submissions"
  on public.property_submissions
  for select
  to authenticated
  using (
    submitted_by = (select auth.uid())
    or (select public.is_site_admin())
  );

create policy "Owners can update their own pending submissions"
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

create policy "Admins review property submissions"
  on public.property_submissions
  for update
  to authenticated
  using ((select public.is_site_admin()))
  with check ((select public.is_site_admin()));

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
