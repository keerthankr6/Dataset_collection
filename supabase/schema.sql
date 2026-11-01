-- Run this once in Supabase -> SQL Editor -> New query -> Run

create table if not exists public.students (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  usn          text not null unique,
  email        text not null,
  consent      boolean not null default false,
  image_count  int  not null default 0,
  status       text not null default 'pending' check (status in ('pending','complete')),
  created_at   timestamptz not null default now(),
  completed_at timestamptz
);

-- Lock the table: only the server (service role key) can read/write it.
alter table public.students enable row level security;

-- Hard cap of 70 students, enforced by the database itself.
create or replace function public.enforce_student_limit() returns trigger
language plpgsql as $$
begin
  if (select count(*) from public.students) >= 70 then
    raise exception 'STUDENT_LIMIT_REACHED';
  end if;
  return new;
end $$;

drop trigger if exists trg_student_limit on public.students;
create trigger trg_student_limit before insert on public.students
  for each row execute function public.enforce_student_limit();

-- Private storage bucket for the face images (JPEG only, 5 MB per file).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('face-images', 'face-images', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;
