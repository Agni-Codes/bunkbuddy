-- D5, after D4. No seeding, balances or changes to the aggregate attendance table.
begin;

create table public.attendance_marks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  semester_id uuid not null,
  section_id uuid not null,
  version_id uuid not null,
  entry_id uuid not null,
  subject_id uuid not null,
  subject_code text not null check (btrim(subject_code) <> ''),
  subject_name text not null,
  original_date date not null check (isfinite(original_date)),
  effective_date date not null check (isfinite(effective_date)),
  starts_at time(0) not null,
  ends_at time(0) not null check (ends_at > starts_at),
  units_snapshot integer not null check (units_snapshot > 0),
  status text not null check (status in ('present','absent','cancelled')),
  entry_revision integer not null check (entry_revision > 0),
  version_revision integer not null check (version_revision > 0),
  exception_id uuid,
  exception_revision integer,
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entry_id, original_date),
  unique (user_id, id),
  foreign key (user_id,semester_id,section_id,version_id,entry_id)
    references public.timetable_entries(user_id,semester_id,section_id,version_id,id),
  foreign key (user_id,semester_id,subject_id)
    references public.subjects(user_id,semester_id,id),
  check ((exception_id is null and exception_revision is null and original_date = effective_date)
      or (exception_id is not null and exception_revision is not null and exception_revision > 0))
);
create index attendance_marks_by_date on public.attendance_marks(user_id,semester_id,effective_date);
create index attendance_marks_by_subject on public.attendance_marks(user_id,semester_id,subject_id,effective_date);

-- A full snapshot at each revision also preserves the previous state on correction.
create table public.attendance_mark_history (
  user_id uuid not null references auth.users on delete cascade,
  mark_id uuid not null,
  revision integer not null check (revision > 0),
  actor_id uuid not null check (actor_id = user_id),
  snapshot jsonb not null,
  changed_at timestamptz not null default clock_timestamp(),
  primary key (mark_id,revision),
  foreign key (user_id,mark_id) references public.attendance_marks(user_id,id)
);
create index attendance_history_by_owner on public.attendance_mark_history(user_id,mark_id);

alter table public.attendance_marks enable row level security;
alter table public.attendance_mark_history enable row level security;
create policy own_read on public.attendance_marks for select to authenticated using (user_id = auth.uid());
create policy own_read on public.attendance_mark_history for select to authenticated using (user_id = auth.uid());
revoke all on public.attendance_marks, public.attendance_mark_history from public, anon, authenticated, service_role;
grant select on public.attendance_marks, public.attendance_mark_history to authenticated;

-- Trigger runs with the writer's privileges. A failed audit append aborts the mark.
create function public.m4c_record_mark() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.attendance_mark_history(user_id,mark_id,revision,actor_id,snapshot)
  values (new.user_id,new.id,new.revision,auth.uid(),to_jsonb(new));
  return new;
end;
$$;
create trigger m4c_mark_history after insert or update on public.attendance_marks
  for each row execute function public.m4c_record_mark();

-- Do not allow history to be rewritten, even by a privileged maintenance job.
-- Account erasure is the only row deletion path.
create function public.m4c_guard_history() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from auth.users where id = old.user_id) then
    return old;
  end if;
  raise exception 'Attendance history is immutable' using errcode = '55000';
end;
$$;
create trigger m4c_history_immutable before update or delete on public.attendance_mark_history
  for each row execute function public.m4c_guard_history();

-- Mirror projectTimetableWeek: half-open ranges, weekly cadence and informational exceptions.
create function public.m4c_effects(p_version uuid, p_entry uuid, p_day date)
returns setof public.timetable_exceptions language sql stable set search_path = '' as $$
  select x.* from public.timetable_exceptions x
  where x.user_id = auth.uid() and x.version_id = p_version
    and (x.entry_id is null or x.entry_id = p_entry)
    and x.deleted_at is null and x.teaching_effect <> 'none'
    and x.starts_on <= p_day and p_day < x.ends_on_exclusive
    and (x.recurrence_mode <> 'weekly' or ((p_day - x.starts_on) / 7) % x.interval_weeks = 0)
$$;

-- Shared by writes and the totals input. Later closures suppress marks without deleting them.
create function public.m4c_block_reason(m public.attendance_marks)
returns text language plpgsql stable set search_path = '' as $$
declare
  effect public.timetable_exceptions;
begin
  if m.effective_date > (statement_timestamp() at time zone 'Asia/Kolkata')::date then
    return 'Future class';
  end if;
  begin
    select * into strict effect from public.m4c_effects(m.version_id,m.entry_id,m.original_date);
  exception
    when no_data_found then effect := null;
    when too_many_rows then return 'Unresolved teaching exceptions';
  end;
  if effect.teaching_effect = 'cancel' then return 'Cancelled class'; end if;
  if effect.id is distinct from m.exception_id
     or (effect.id is not null and (effect.replacement_on, effect.replacement_starts_at, effect.replacement_ends_at)
        is distinct from (m.effective_date,m.starts_at,m.ends_at)) then
    return 'Reschedule requires review';
  end if;
  if m.effective_date <> m.original_date and exists (
    select 1 from public.m4c_effects(m.version_id,m.entry_id,m.effective_date) where teaching_effect = 'cancel'
  ) then return 'Cancelled replacement'; end if;

  if exists (
    select 1 from public.academic_events a
    where a.user_id = m.user_id and a.semester_id = m.semester_id
      and a.calendar_status = 'active' and a.reviewed_by = m.user_id and a.reviewed_at is not null
      and a.starts_on <= m.effective_date and m.effective_date < a.ends_on_exclusive
      and (a.category in ('holiday','vacation','closure') or (
        a.category = 'exam' and a.exam_date_confirmed_by = m.user_id and a.exam_date_confirmed_at is not null
        and a.start_time < m.ends_at and m.starts_at < a.end_time
        and (lower(btrim(a.subject_label)) = lower(m.subject_code) or (
          lower(btrim(a.subject_label)) = lower(btrim(m.subject_name))
          and not exists (
            select 1 from public.subjects s
            where s.user_id = m.user_id and s.semester_id = m.semester_id and s.deleted_at is null
              and lower(btrim(s.name)) = lower(btrim(a.subject_label))
              and lower(btrim(s.code)) is distinct from lower(m.subject_code)
          )
        ))
      ))
  ) then return 'Blocked by reviewed academic calendar'; end if;
  return null;
end;
$$;

-- No business arithmetic here. The core engine will aggregate only the returned snapshots.
create function public.m4c_countable_attendance(p_semester_id uuid)
returns setof public.attendance_marks language sql stable security definer set search_path = '' as $$
  select m.* from public.attendance_marks m
  where m.user_id = auth.uid() and m.semester_id = p_semester_id
    and m.status in ('present','absent') and public.m4c_block_reason(m) is null
$$;

-- Require the revisions the client actually displayed, including any replacement.
-- No caller-supplied owner, subject, units, time, effective date or audit fields.
create function public.m4c_save_attendance(
  p_entry_id uuid, p_original_date date, p_status text,
  p_entry_revision integer, p_version_revision integer, p_expected_revision integer,
  p_exception_id uuid default null, p_exception_revision integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  e public.timetable_entries;
  v public.timetable_versions;
  s public.subjects;
  move public.timetable_exceptions;
  mark public.attendance_marks;
  reason text;
begin
  if uid is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_entry_id is null or p_original_date is null or not isfinite(p_original_date)
     or p_status is null or p_status not in ('present','absent','cancelled')
     or p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'Invalid attendance request' using errcode = '22023';
  end if;

  -- D1 locks the entry before its version. All entry/exception mutations lock that version.
  select * into e from public.timetable_entries
    where user_id = uid and id = p_entry_id for update;
  if not found then raise exception 'Unavailable entry' using errcode = '42501'; end if;
  select * into v from public.timetable_versions
    where user_id = uid and semester_id = e.semester_id and section_id = e.section_id
      and id = e.version_id for update;
  if not found or e.revision is distinct from p_entry_revision or v.revision is distinct from p_version_revision then
    raise exception 'Stale timetable' using errcode = '40001';
  end if;
  select * into mark from public.attendance_marks
    where user_id = uid and entry_id = e.id and original_date = p_original_date for update;
  if coalesce(mark.revision,0) <> p_expected_revision then
    raise exception 'Attendance revision conflict' using errcode = '40001';
  end if;

  if mark.id is null then
    if e.deleted_at is not null or v.deleted_at is not null or v.status <> 'active'
       or p_original_date < v.starts_on or p_original_date >= v.ends_on_exclusive
       or extract(isodow from p_original_date) <> e.weekday
       or not exists (select 1 from public.academic_sections a
          where a.id = e.section_id and a.user_id = uid and a.deleted_at is null) then
      raise exception 'No active class on this date' using errcode = '22023';
    end if;

    select * into s from public.subjects
      where id = e.subject_id and user_id = uid and semester_id = e.semester_id
        and deleted_at is null and nullif(btrim(code),'') is not null
        and lower(btrim(code)) = lower(btrim(e.subject_code)) for share;
    if not found then raise exception 'Confirm a matching subject code first' using errcode = '23503'; end if;

    mark.user_id := uid;
    mark.semester_id := e.semester_id;
    mark.section_id := e.section_id;
    mark.version_id := e.version_id;
    mark.entry_id := e.id;
    mark.subject_id := s.id;
    mark.subject_code := btrim(s.code);
    mark.subject_name := s.name;
    mark.original_date := p_original_date;
    mark.units_snapshot := e.attendance_units;
  end if;

  select * into move from public.m4c_effects(v.id,e.id,p_original_date)
    where teaching_effect = 'reschedule';
  if move.id is distinct from p_exception_id or move.revision is distinct from p_exception_revision then
    raise exception 'Stale replacement' using errcode = '40001';
  end if;
  if mark.id is null then
    mark.exception_id := move.id;
    mark.effective_date := coalesce(move.replacement_on,p_original_date);
    mark.starts_at := coalesce(move.replacement_starts_at,e.starts_at);
    mark.ends_at := coalesce(move.replacement_ends_at,e.ends_at);
    -- Reject a contradictory timetable rather than silently changing its unit count.
    if (mark.ends_at - mark.starts_at = interval '1 hour' and mark.units_snapshot <> 1)
       or (mark.ends_at - mark.starts_at = interval '2 hours' and mark.units_snapshot <> 2) then
      raise exception 'Correct attendance units for this class duration' using errcode = '22023';
    end if;
  end if;

  reason := public.m4c_block_reason(mark);
  if reason is not null then raise exception '%', reason using errcode = '22023'; end if;

  -- A moved/cancelled original does not occupy the time slot. Check incoming
  -- replacements separately, including another occurrence of the same entry.
  if exists (
    select 1 from public.timetable_versions other
    where other.user_id = uid and other.section_id = v.section_id and other.id <> v.id
      and other.status = 'active' and other.deleted_at is null and v.status = 'active'
      and other.starts_on <= mark.effective_date and mark.effective_date < other.ends_on_exclusive
  ) or exists (
    select 1 from public.timetable_entries other
    where other.user_id = uid and other.version_id = v.id and other.deleted_at is null
      and (other.id <> e.id or mark.original_date <> mark.effective_date)
      and other.weekday = extract(isodow from mark.effective_date)
      and other.starts_at < mark.ends_at and mark.starts_at < other.ends_at
      and not exists (select 1 from public.m4c_effects(v.id,other.id,mark.effective_date))
  ) or exists (
    select 1 from public.timetable_exceptions x
    where x.user_id = uid and x.version_id = v.id and x.deleted_at is null
      and x.id is distinct from move.id and x.teaching_effect = 'reschedule'
      and x.replacement_on = mark.effective_date
      and x.replacement_starts_at < mark.ends_at and mark.starts_at < x.replacement_ends_at
  ) then raise exception 'Unresolved timetable overlap' using errcode = '22023'; end if;

  if mark.id is null then
    insert into public.attendance_marks(
      user_id,semester_id,section_id,version_id,entry_id,subject_id,subject_code,subject_name,
      original_date,effective_date,starts_at,ends_at,units_snapshot,status,entry_revision,
      version_revision,exception_id,exception_revision
    ) values (
      uid,e.semester_id,e.section_id,v.id,e.id,mark.subject_id,mark.subject_code,mark.subject_name,
      p_original_date,mark.effective_date,mark.starts_at,mark.ends_at,mark.units_snapshot,p_status,
      e.revision,v.revision,move.id,move.revision
    ) returning * into mark;
  elsif mark.status <> p_status then
    -- Corrections can outlive an active version. Never reprice or relink a past mark.
    update public.attendance_marks set status = p_status, revision = revision + 1,
      entry_revision = e.revision, version_revision = v.revision,
      exception_revision = move.revision, updated_at = clock_timestamp()
      where id = mark.id and user_id = uid returning * into mark;
  end if;
  return to_jsonb(mark);
end;
$$;

revoke all on function public.m4c_record_mark(), public.m4c_guard_history(),
  public.m4c_effects(uuid,uuid,date), public.m4c_block_reason(public.attendance_marks),
  public.m4c_countable_attendance(uuid),
  public.m4c_save_attendance(uuid,date,text,integer,integer,integer,uuid,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.m4c_countable_attendance(uuid),
  public.m4c_save_attendance(uuid,date,text,integer,integer,integer,uuid,integer)
  to authenticated;
commit;
