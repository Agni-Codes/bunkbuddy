begin;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  institution_id text not null default 'default',
  created_at timestamptz not null default now()
);
create table public.semesters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  number int not null check (number > 0), label text,
  start_date date, end_date date,
  unique(user_id, number), unique(user_id, id),
  check(end_date >= start_date)
);
create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  semester_id uuid not null,
  code text, name text not null,
  credits numeric(3,1) not null check(credits >= 0),
  source text not null default 'manual' check(source in ('portal','manual')),
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique(user_id, id),
  foreign key(user_id, semester_id) references public.semesters(user_id, id) on delete cascade
);
create table public.attendance (
  subject_id uuid primary key,
  user_id uuid not null references auth.users on delete cascade,
  attended int not null check(attended >= 0),
  held int not null check(held >= attended),
  remaining_planned int check(remaining_planned >= 0),
  as_of timestamptz not null default now(),
  source text not null default 'manual' check(source in ('portal','manual')),
  foreign key(user_id, subject_id) references public.subjects(user_id, id) on delete cascade
);
create table public.assessment_components (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  subject_id uuid not null,
  name text not null, kind text not null check(kind in ('internal','external','practical','other')),
  max_marks numeric not null check(max_marks > 0),
  weight_percent numeric not null check(weight_percent between 0 and 100),
  sort int not null default 0, unique(user_id, id),
  foreign key(user_id, subject_id) references public.subjects(user_id, id) on delete cascade
);
create table public.assessment_scores (
  component_id uuid primary key,
  user_id uuid not null references auth.users on delete cascade,
  score numeric check(score >= 0),
  source text not null default 'manual' check(source in ('portal','manual')),
  updated_at timestamptz not null default now(),
  foreign key(user_id, component_id) references public.assessment_components(user_id, id) on delete cascade
);
create table public.grade_results (
  subject_id uuid primary key,
  user_id uuid not null references auth.users on delete cascade,
  grade text not null, grade_points numeric not null check(grade_points between 0 and 10),
  credits numeric(3,1) not null check(credits >= 0),
  foreign key(user_id, subject_id) references public.subjects(user_id, id) on delete cascade
);
create table public.targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  semester_id uuid not null, target_sgpa numeric(4,2) not null check(target_sgpa between 0 and 10),
  created_at timestamptz not null default now(),
  foreign key(user_id, semester_id) references public.semesters(user_id, id) on delete cascade
);
create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  adapter_id text not null, adapter_version text not null,
  status text not null check(status in ('success','failed')), error_code text,
  started_at timestamptz not null default now(), finished_at timestamptz,
  unique(user_id, id)
);
create table public.sync_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  sync_run_id uuid not null, payload jsonb not null,
  created_at timestamptz not null default now(),
  foreign key(user_id, sync_run_id) references public.sync_runs(user_id, id) on delete cascade
);

-- Personal rule overrides. Editing these never modifies another student's configuration.
create table public.academic_settings (
  user_id uuid primary key references auth.users on delete cascade,
  config jsonb not null check(jsonb_typeof(config) = 'object'),
  revision int not null default 1 check(revision > 0),
  updated_at timestamptz not null default now()
);
create function public.advance_settings_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end;
$$;
create trigger academic_settings_revision before update on public.academic_settings
for each row execute function public.advance_settings_revision();

create function public.create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id) values(new.id);
  return new;
end;
$$;
create trigger bunkbuddy_create_profile after insert on auth.users
for each row execute function public.create_profile();
insert into public.profiles(id) select id from auth.users on conflict do nothing;

do $$ declare t text; begin
  foreach t in array array['semesters','subjects','attendance','assessment_components',
    'assessment_scores','grade_results','targets','academic_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own_rows on public.%I for all to authenticated using(user_id = auth.uid()) with check(user_id = auth.uid())', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create index on public.%I(user_id)', t);
  end loop;
  foreach t in array array['sync_runs','sync_snapshots'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy read_own on public.%I for select to authenticated using(user_id = auth.uid())', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create index on public.%I(user_id)', t);
  end loop;
end $$;
alter table public.profiles enable row level security;
create policy own_profile on public.profiles for all to authenticated using(id = auth.uid()) with check(id = auth.uid());
grant select, insert, update, delete on public.profiles to authenticated;
grant all on public.profiles, public.semesters, public.subjects, public.attendance,
  public.assessment_components, public.assessment_scores, public.grade_results,
  public.targets, public.sync_runs, public.sync_snapshots, public.academic_settings to service_role;
revoke all on function public.create_profile() from public;
revoke all on function public.advance_settings_revision() from public;

commit;
