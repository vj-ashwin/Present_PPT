-- 1. Keepalive table (a GitHub Actions cron reads it so the free project is not paused)
create table if not exists public.keepalive (
  id integer primary key,
  updated_at timestamptz not null default now()
);

insert into public.keepalive (id, updated_at)
values (1, now())
on conflict (id) do nothing;

alter table public.keepalive enable row level security;

drop policy if exists "Allow public read on keepalive" on public.keepalive;
create policy "Allow public read on keepalive"
on public.keepalive
for select
to anon, authenticated
using (true);

-- 2. Storage bucket for slide images and exported .pptx assets
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'present-ppt-assets',
  'present-ppt-assets',
  false, -- private: the app shows files through short-lived signed links
  52428800, -- 50 MB per file: large exports are downloaded from here
  array[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit;

-- No storage policy is needed. The Next.js server uses SUPABASE_SECRET_KEY,
-- which bypasses RLS; everyone else is denied. This removes the old open policy.
drop policy if exists "Allow public read on present-ppt-assets" on storage.objects;
