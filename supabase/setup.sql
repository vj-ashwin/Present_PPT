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
  true,
  10485760, -- 10 MB per file limit
  array[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do nothing;

-- Public read of objects in the bucket. Uploads and deletes go through the
-- Next.js server using SUPABASE_SECRET_KEY, which bypasses RLS.
drop policy if exists "Allow public read on present-ppt-assets" on storage.objects;
create policy "Allow public read on present-ppt-assets"
on storage.objects
for select
to public
using (bucket_id = 'present-ppt-assets');
