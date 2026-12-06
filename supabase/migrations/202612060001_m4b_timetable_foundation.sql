-- M4b P1 only. No seeds, institution defaults, source uploads or portal access.
begin;

-- Add a scoped candidate key without changing existing subject rows or semantics.
alter table public.subjects add constraint subjects_owner_semester_id_key
  unique(user_id, semester_id, id);

create table public.academic_sections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  semester_id uuid not null,
  label text not null check(length(btrim(label)) > 0),
  revision int not null default 1 check(revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique(user_id, semester_id, id),
  foreign key(user_id, semester_id) references public.semesters(user_id, id)
);
create unique index academic_sections_live_label on public.academic_sections
  (user_id, semester_id, lower(btrim(label))) where deleted_at is null;

create table public.timetable_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  semester_id uuid not null,
  section_id uuid not null,
  label text not null check(length(btrim(label)) > 0),
  timezone text not null,
  starts_on date,
  ends_on_exclusive date,
  status text not null default 'draft' check(status in ('draft','active','archived')),
  supersedes_id uuid,
  revision int not null default 1 check(revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique(user_id, semester_id, section_id, id),
  foreign key(user_id, semester_id, section_id)
    references public.academic_sections(user_id, semester_id, id),
  foreign key(user_id, semester_id, section_id, supersedes_id)
    references public.timetable_versions(user_id, semester_id, section_id, id),
  check(supersedes_id is distinct from id),
  check(starts_on is null or isfinite(starts_on)),
  check(ends_on_exclusive is null or isfinite(ends_on_exclusive)),
  check(starts_on is null or ends_on_exclusive is null or ends_on_exclusive > starts_on),
  check(status <> 'active' or (starts_on is not null and ends_on_exclusive is not null))
);

create table public.timetable_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  semester_id uuid not null,
  section_id uuid not null,
  version_id uuid not null,
  subject_id uuid,
  subject_label text not null check(length(btrim(subject_label)) > 0),
  subject_code text,
  faculty text,
  room text,
  weekday int not null check(weekday between 1 and 7), -- ISO Monday=1
  starts_at time(0) not null,
  ends_at time(0) not null,
  attendance_units int not null check(attendance_units > 0),
  revision int not null default 1 check(revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique(user_id, semester_id, section_id, version_id, id),
  foreign key(user_id, semester_id, section_id, version_id)
    references public.timetable_versions(user_id, semester_id, section_id, id),
  foreign key(user_id, semester_id, subject_id)
    references public.subjects(user_id, semester_id, id),
  check(ends_at > starts_at),
  check(extract(second from starts_at) = 0 and extract(second from ends_at) = 0),
  check(ends_at < time '24:00')
);

create table public.timetable_exceptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  semester_id uuid not null,
  section_id uuid not null,
  version_id uuid not null,
  entry_id uuid,
  kind text not null check(kind in ('cancellation','closure','holiday','exam_day','reschedule')),
  recurrence_mode text not null check(recurrence_mode in ('once','range','weekly')),
  starts_on date not null check(isfinite(starts_on)),
  ends_on_exclusive date not null check(isfinite(ends_on_exclusive)),
  interval_weeks int,
  teaching_effect text not null check(teaching_effect in ('none','cancel','reschedule')),
  replacement_on date,
  replacement_starts_at time(0),
  replacement_ends_at time(0),
  replacement_faculty text,
  replacement_room text,
  reason text not null check(length(btrim(reason)) > 0),
  revision int not null default 1 check(revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key(user_id, semester_id, section_id, version_id)
    references public.timetable_versions(user_id, semester_id, section_id, id),
  foreign key(user_id, semester_id, section_id, version_id, entry_id)
    references public.timetable_entries(user_id, semester_id, section_id, version_id, id),
  check(ends_on_exclusive > starts_on),
  check(recurrence_mode <> 'once' or ends_on_exclusive = starts_on + 1),
  check((recurrence_mode = 'weekly' and entry_id is not null and interval_weeks is not null and interval_weeks > 0)
     or (recurrence_mode <> 'weekly' and interval_weeks is null)),
  check((kind = 'reschedule' and teaching_effect = 'reschedule' and recurrence_mode = 'once'
    and entry_id is not null and replacement_on is not null and isfinite(replacement_on)
    and replacement_starts_at is not null and replacement_ends_at is not null
    and replacement_ends_at > replacement_starts_at
    and replacement_ends_at < time '24:00'
    and extract(second from replacement_starts_at) = 0
    and extract(second from replacement_ends_at) = 0)
    or (kind <> 'reschedule' and teaching_effect <> 'reschedule'
      and replacement_on is null and replacement_starts_at is null and replacement_ends_at is null
      and replacement_faculty is null and replacement_room is null)),
  check(kind <> 'cancellation' or (entry_id is not null and teaching_effect = 'cancel'))
);
-- One original occurrence has at most one live direct override, regardless of its kind.
create unique index timetable_exception_original_once on public.timetable_exceptions
  (user_id, entry_id, starts_on)
  where recurrence_mode = 'once' and entry_id is not null and deleted_at is null;

create table public.calendar_revisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  entity text not null check(entity in ('academic_sections','timetable_versions','timetable_entries','timetable_exceptions')),
  record_id uuid not null,
  revision int not null check(revision > 0),
  actor_id uuid,
  operation text not null check(operation in ('insert','update','soft_delete','restore')),
  before_data jsonb,
  after_data jsonb not null,
  created_at timestamptz not null default now(),
  unique(user_id, entity, record_id, revision)
);

-- Private trigger functions; no callable definer mutation surface.
create function public.m4b_guard_record() returns trigger
language plpgsql set search_path = '' as $$
declare
  parent public.timetable_versions;
  entry public.timetable_entries;
begin
  if TG_OP = 'UPDATE' then
    if NEW.id <> OLD.id or NEW.user_id <> OLD.user_id or NEW.semester_id <> OLD.semester_id
       or NEW.created_at <> OLD.created_at then
      raise exception 'Record identity and semester are immutable' using errcode='23514';
    end if;
    if TG_TABLE_NAME <> 'academic_sections' then
      if NEW.section_id <> OLD.section_id then raise exception 'Section is immutable' using errcode='23514'; end if;
    end if;
    if TG_TABLE_NAME in ('timetable_entries','timetable_exceptions') then
      if NEW.version_id <> OLD.version_id then raise exception 'Version is immutable' using errcode='23514'; end if;
    end if;
    if TG_TABLE_NAME = 'timetable_versions' then
      if NEW.supersedes_id is distinct from OLD.supersedes_id then
        raise exception 'Supersession identity is immutable' using errcode='23514';
      end if;
    end if;
    if TG_TABLE_NAME = 'timetable_exceptions' then
      if NEW.entry_id is distinct from OLD.entry_id or NEW.starts_on <> OLD.starts_on
        or NEW.recurrence_mode <> OLD.recurrence_mode then
        raise exception 'Original occurrence identity is immutable; cancel and create an explicit revision' using errcode='23514';
      end if;
    end if;
    NEW.revision := OLD.revision + 1;
    NEW.created_at := OLD.created_at;
  else
    NEW.revision := 1;
    NEW.created_at := now();
  end if;
  NEW.updated_at := now();

  if TG_TABLE_NAME = 'academic_sections' then
    if NEW.deleted_at is not null and exists(
      select 1 from public.timetable_versions v
      where v.user_id=NEW.user_id and v.section_id=NEW.id and v.deleted_at is null
    ) then raise exception 'Archive/delete child versions first' using errcode='23514'; end if;
  elsif TG_TABLE_NAME = 'timetable_versions' then
    -- Serialize activations/edits within a section so concurrent overlaps cannot slip through.
    perform 1 from public.academic_sections s where s.id=NEW.section_id
      and s.user_id=NEW.user_id and s.semester_id=NEW.semester_id and s.deleted_at is null for update;
    if not found then raise exception 'Unavailable parent section' using errcode='23503'; end if;
    if not exists(select 1 from pg_catalog.pg_timezone_names where name=NEW.timezone)
      then raise exception 'Unknown IANA timezone' using errcode='23514'; end if;
    if TG_OP='UPDATE' and (
      NEW.starts_on is distinct from OLD.starts_on or NEW.ends_on_exclusive is distinct from OLD.ends_on_exclusive
    ) and exists(select 1 from public.timetable_exceptions x
      where x.user_id=NEW.user_id and x.version_id=NEW.id and x.deleted_at is null
        and ((NEW.starts_on is not null and x.starts_on<NEW.starts_on)
          or (NEW.ends_on_exclusive is not null and (x.ends_on_exclusive>NEW.ends_on_exclusive
            or x.replacement_on>=NEW.ends_on_exclusive))
          or (NEW.starts_on is not null and x.replacement_on<NEW.starts_on))) then
      raise exception 'New range would orphan exceptions' using errcode='23514';
    end if;
  else
    select * into parent from public.timetable_versions v where v.id=NEW.version_id
      and v.user_id=NEW.user_id and v.semester_id=NEW.semester_id and v.section_id=NEW.section_id
      and v.deleted_at is null for update;
    if not found then raise exception 'Unavailable parent version' using errcode='23503'; end if;
    if TG_TABLE_NAME='timetable_entries' and TG_OP='UPDATE' then
      if (NEW.weekday<>OLD.weekday or NEW.deleted_at is not null) and exists(
        select 1 from public.timetable_exceptions x
        where x.entry_id=NEW.id and x.user_id=NEW.user_id and x.deleted_at is null
      ) then raise exception 'Change would orphan exceptions; resolve them first' using errcode='23514'; end if;
    end if;
    if TG_TABLE_NAME='timetable_exceptions' and NEW.deleted_at is null then
      if NEW.entry_id is not null then
        select * into entry from public.timetable_entries e where e.id=NEW.entry_id
          and e.user_id=NEW.user_id and e.version_id=NEW.version_id and e.section_id=NEW.section_id
          and e.semester_id=NEW.semester_id and e.deleted_at is null;
        if not found then raise exception 'Unavailable original entry' using errcode='23503'; end if;
        if NEW.recurrence_mode in ('once','weekly') and extract(isodow from NEW.starts_on)<>entry.weekday
          then raise exception 'Original date does not match entry weekday' using errcode='23514'; end if;
      end if;
      if (parent.starts_on is not null and NEW.starts_on<parent.starts_on)
        or (parent.ends_on_exclusive is not null and NEW.ends_on_exclusive>parent.ends_on_exclusive)
        or (parent.starts_on is not null and NEW.replacement_on<parent.starts_on)
        or (parent.ends_on_exclusive is not null and NEW.replacement_on>=parent.ends_on_exclusive) then
        raise exception 'Exception is outside the explicit version range' using errcode='23514';
      end if;
    end if;
  end if;
  return NEW;
end;
$$;

create function public.m4b_audit_record() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.calendar_revisions(user_id,entity,record_id,revision,actor_id,operation,before_data,after_data)
  values(NEW.user_id,TG_TABLE_NAME,NEW.id,NEW.revision,auth.uid(),
    case when TG_OP='INSERT' then 'insert'
      when OLD.deleted_at is null and NEW.deleted_at is not null then 'soft_delete'
      when OLD.deleted_at is not null and NEW.deleted_at is null then 'restore' else 'update' end,
    case when TG_OP='INSERT' then null else to_jsonb(OLD) end,to_jsonb(NEW));
  return NEW;
end;
$$;

-- Read only at the table boundary. All client writes go through the revision-checked RPC.
do $$
declare t text;
begin
  foreach t in array array['academic_sections','timetable_versions','timetable_entries','timetable_exceptions'] loop
    execute format('create trigger m4b_guard before insert or update on public.%I for each row execute function public.m4b_guard_record()',t);
    execute format('create trigger m4b_audit after insert or update on public.%I for each row execute function public.m4b_audit_record()',t);
  end loop;
  foreach t in array array['academic_sections','timetable_versions','timetable_entries','timetable_exceptions','calendar_revisions'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('create policy own_read on public.%I for select to authenticated using(user_id=auth.uid())',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('grant select,insert,update,delete on public.%I to service_role',t);
    execute format('create index on public.%I(user_id)',t);
  end loop;
end $$;
-- Audit history is append-only for ordinary API roles, including the application service role.
revoke insert,update,delete on public.calendar_revisions from service_role;

create function public.m4b_timetable_warnings(p_entity text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  result jsonb := '[]';
  r record;
begin
  if owner_id is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_entity='academic_sections' then
    return result;
  elsif p_entity='timetable_versions' then
    select * into r from public.timetable_versions where id=p_id and user_id=owner_id;
    if found and r.deleted_at is null and r.status='active' then
      select coalesce(jsonb_agg(jsonb_build_object('code','active_version_overlap','record_id',v.id,'requires_resolution',true)),'[]')
        into result from public.timetable_versions v where v.user_id=owner_id and v.id<>r.id
        and v.section_id=r.section_id and v.semester_id=r.semester_id and v.status='active' and v.deleted_at is null
        and daterange(v.starts_on,v.ends_on_exclusive,'[)') && daterange(r.starts_on,r.ends_on_exclusive,'[)');
    end if;
  elsif p_entity='timetable_entries' then
    select * into r from public.timetable_entries where id=p_id and user_id=owner_id;
    if found and r.deleted_at is null then
      select coalesce(jsonb_agg(jsonb_build_object('code','entry_overlap','record_id',e.id,'requires_resolution',false)),'[]')
      into result from public.timetable_entries e
      join public.timetable_versions v on v.id=e.version_id and v.user_id=e.user_id
      join public.timetable_versions current_v on current_v.id=r.version_id and current_v.user_id=owner_id
      where e.user_id=owner_id and e.id<>r.id and e.deleted_at is null and v.deleted_at is null
        and v.status<>'archived' and e.weekday=r.weekday and e.starts_at<r.ends_at and e.ends_at>r.starts_at
        and daterange(v.starts_on,v.ends_on_exclusive,'[)') && daterange(current_v.starts_on,current_v.ends_on_exclusive,'[)')
        and (e.version_id=r.version_id
          or (nullif(btrim(r.faculty),'') is not null and lower(btrim(e.faculty))=lower(btrim(r.faculty)))
          or (nullif(btrim(r.room),'') is not null and lower(btrim(e.room))=lower(btrim(r.room))));
    end if;
  elsif p_entity='timetable_exceptions' then
    select * into r from public.timetable_exceptions where id=p_id and user_id=owner_id;
    if found and r.deleted_at is null then
      -- Conservative rule intersection: no hidden precedence or interval interpretation.
      select coalesce(jsonb_agg(jsonb_build_object('code','exception_scope_overlap','record_id',x.id,'requires_resolution',true)),'[]')
      into result from public.timetable_exceptions x where x.user_id=owner_id and x.version_id=r.version_id
        and x.id<>r.id and x.deleted_at is null and (x.entry_id is null or r.entry_id is null or x.entry_id=r.entry_id)
        and daterange(x.starts_on,x.ends_on_exclusive,'[)') && daterange(r.starts_on,r.ends_on_exclusive,'[)');
      if r.kind='reschedule' then
        select result || coalesce(jsonb_agg(jsonb_build_object('code','replacement_overlap','record_id',e.id,'requires_resolution',false)),'[]')
        into result from public.timetable_entries e where e.user_id=owner_id and e.version_id=r.version_id
          and e.deleted_at is null and e.weekday=extract(isodow from r.replacement_on)
          and e.starts_at<r.replacement_ends_at and e.ends_at>r.replacement_starts_at
          and not(e.id=r.entry_id and r.starts_on=r.replacement_on);
        select result || coalesce(jsonb_agg(jsonb_build_object('code','replacement_exception_overlap','record_id',x.id,'requires_resolution',false)),'[]')
        into result from public.timetable_exceptions x where x.user_id=owner_id and x.version_id=r.version_id
          and x.id<>r.id and x.deleted_at is null and x.kind='reschedule'
          and x.replacement_on=r.replacement_on and x.replacement_starts_at<r.replacement_ends_at
          and x.replacement_ends_at>r.replacement_starts_at;
      end if;
    end if;
  else raise exception 'Unsupported entity' using errcode='22023';
  end if;
  return result;
end;
$$;

create function public.m4b_save_timetable(
  p_entity text, p_id uuid, p_expected_revision int, p_data jsonb,
  p_acknowledge_conflicts boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  editable text[];
  defaults jsonb;
  previous jsonb;
  candidate jsonb;
  saved jsonb;
  warnings jsonb;
  assignments text;
  warning_detail text;
  field text;
begin
  if owner_id is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_id is null or p_expected_revision is null or p_expected_revision<0
    or p_data is null or jsonb_typeof(p_data)<>'object' then
    raise exception 'Invalid mutation envelope' using errcode='22023';
  end if;
  case p_entity
    when 'academic_sections' then editable:=array['semester_id','label','deleted_at']; defaults:='{}';
    when 'timetable_versions' then editable:=array['semester_id','section_id','label','timezone','starts_on','ends_on_exclusive','status','supersedes_id','deleted_at']; defaults:='{"status":"draft"}';
    when 'timetable_entries' then editable:=array['semester_id','section_id','version_id','subject_id','subject_label','subject_code','faculty','room','weekday','starts_at','ends_at','attendance_units','deleted_at']; defaults:='{}';
    when 'timetable_exceptions' then editable:=array['semester_id','section_id','version_id','entry_id','kind','recurrence_mode','starts_on','ends_on_exclusive','interval_weeks','teaching_effect','replacement_on','replacement_starts_at','replacement_ends_at','replacement_faculty','replacement_room','reason','deleted_at']; defaults:='{}';
    else raise exception 'Unsupported entity' using errcode='22023';
  end case;
  if exists(select 1 from jsonb_object_keys(p_data) k where not(k=any(editable))) then
    raise exception 'Unknown or protected field' using errcode='22023';
  end if;
  foreach field in array array['starts_on','ends_on_exclusive','replacement_on'] loop
    if p_data ? field and p_data->field <> 'null'::jsonb
      and (jsonb_typeof(p_data->field)<>'string' or (p_data->>field) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
      raise exception 'Date must be an explicit ISO calendar date' using errcode='22023';
    end if;
  end loop;
  foreach field in array array['starts_at','ends_at','replacement_starts_at','replacement_ends_at'] loop
    if p_data ? field and p_data->field <> 'null'::jsonb
      and (jsonb_typeof(p_data->field)<>'string' or (p_data->>field) !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$') then
      raise exception 'Time must be an explicit minute-precision local time' using errcode='22023';
    end if;
  end loop;
  execute format('select to_jsonb(t) from public.%I t where id=$1 and user_id=$2 for update',p_entity)
    into previous using p_id,owner_id;
  if p_expected_revision=0 then
    if previous is not null then raise exception 'Revision conflict' using errcode='40001'; end if;
    candidate:=defaults || p_data || jsonb_build_object('id',p_id,'user_id',owner_id,'revision',1,'created_at',now(),'updated_at',now());
  else
    if previous is null or (previous->>'revision')::int<>p_expected_revision then
      raise exception 'Revision conflict or unavailable record' using errcode='40001';
    end if;
    candidate:=previous || p_data;
  end if;
  -- This inner block rolls back both the row and its audit when approval is required.
  begin
    if p_expected_revision=0 then
      execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I,$1) returning to_jsonb(%I)',p_entity,p_entity,p_entity)
        into saved using candidate;
    else
      select string_agg(format('%I = incoming.%I',k,k),',') into assignments from unnest(editable) k;
      execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I,$1) incoming where t.id=$2 and t.user_id=$3 returning to_jsonb(t)',p_entity,assignments,p_entity)
        into saved using candidate,p_id,owner_id;
    end if;
    warnings:=public.m4b_timetable_warnings(p_entity,p_id);
    if jsonb_array_length(warnings)>0 and (
      not coalesce(p_acknowledge_conflicts,false)
      or exists(select 1 from jsonb_array_elements(warnings) w where (w->>'requires_resolution')::boolean)
    ) then raise exception using errcode='PZ001',message='Conflict review required',detail=warnings::text; end if;
  exception when sqlstate 'PZ001' then
    get stacked diagnostics warning_detail=PG_EXCEPTION_DETAIL;
    return jsonb_build_object('applied',false,'record',null,'warnings',warning_detail::jsonb);
  end;
  return jsonb_build_object('applied',true,'record',saved,'warnings',warnings);
end;
$$;

revoke all on function public.m4b_guard_record() from public,anon,authenticated,service_role;
revoke all on function public.m4b_audit_record() from public,anon,authenticated,service_role;
revoke all on function public.m4b_timetable_warnings(text,uuid) from public,anon,authenticated,service_role;
revoke all on function public.m4b_save_timetable(text,uuid,int,jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function public.m4b_timetable_warnings(text,uuid) to authenticated;
grant execute on function public.m4b_save_timetable(text,uuid,int,jsonb,boolean) to authenticated;

commit;
