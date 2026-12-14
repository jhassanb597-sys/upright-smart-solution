create table if not exists public.favorite_properties (
  user_id uuid not null references auth.users (id) on delete cascade,
  property_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, property_id)
);

create table if not exists public.user_property_submissions (
  id uuid primary key default gen_random_uuid(),
  submitted_by uuid not null references auth.users (id) on delete cascade,
  title text not null,
  purpose text not null check (purpose in ('sell', 'rent_out')),
  property_type text not null,
  area text not null,
  price text not null,
  size text not null,
  contact_number text not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null
);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.favorite_properties enable row level security;
alter table public.user_property_submissions enable row level security;
alter table public.admin_users enable row level security;

revoke all on public.admin_users from anon, authenticated;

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

grant select, insert, delete on public.favorite_properties to authenticated;
grant select on public.user_property_submissions to authenticated;
grant insert (
  submitted_by,
  title,
  purpose,
  property_type,
  area,
  price,
  size,
  contact_number
) on public.user_property_submissions to authenticated;
grant update (
  status,
  admin_note,
  reviewed_at,
  reviewed_by
) on public.user_property_submissions to authenticated;

drop policy if exists "Users manage their own favorites" on public.favorite_properties;
create policy "Users manage their own favorites"
  on public.favorite_properties
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Users and admins read submissions" on public.user_property_submissions;
create policy "Users and admins read submissions"
  on public.user_property_submissions
  for select
  to authenticated
  using (
    submitted_by = (select auth.uid())
    or (select public.is_site_admin())
  );

drop policy if exists "Users submit their own properties" on public.user_property_submissions;
create policy "Users submit their own properties"
  on public.user_property_submissions
  for insert
  to authenticated
  with check (
    submitted_by = (select auth.uid())
    and status = 'pending'
  );

drop policy if exists "Admins review property submissions" on public.user_property_submissions;
create policy "Admins review property submissions"
  on public.user_property_submissions
  for update
  to authenticated
  using ((select public.is_site_admin()))
  with check ((select public.is_site_admin()));
