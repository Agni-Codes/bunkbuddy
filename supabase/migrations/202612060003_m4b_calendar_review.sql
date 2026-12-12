-- D3 / P4. Install M2, D1 and D2 first. No hosted application from CI/build.
begin;
create table public.extraction_runs(
 id uuid primary key,user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,source_id uuid not null,
 source_revision int not null,provider_id text not null,provider_version text not null,
 status text not null check(status in ('running','completed','partial','failed','cancelled','erased')),
 worker_nonce uuid,revision int not null default 1 check(revision>0),pages jsonb not null default '[]',
 errors jsonb not null default '[]',candidate_count int not null default 0,
 started_at timestamptz not null default now(),finished_at timestamptz,deadline_at timestamptz not null,
 last_operation_id uuid,last_review_hash text,last_review_result jsonb,
 unique(user_id,semester_id,source_id,id),
 foreign key(user_id,semester_id,source_id) references public.academic_sources(user_id,semester_id,id),
 check(jsonb_typeof(pages)='array'),check(jsonb_typeof(errors)='array'),check(candidate_count between 0 and 300)
);
create unique index extraction_one_active on public.extraction_runs(user_id,source_id) where status='running';
create table public.academic_events(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,
 title text not null check(length(btrim(title)) between 1 and 300),
 category text not null check(category in ('holiday','vacation','closure','exam','exam_period','semester_start','semester_end','semester_period','other')),
 starts_on date not null,ends_on_exclusive date not null,description text not null check(length(description)<=4000),
 start_time time(0),end_time time(0),venue text,subject_label text,exam_type text,
 revision int not null default 1 check(revision>0),officially_verified boolean not null default false check(not officially_verified),
 reviewed_by uuid not null,reviewed_at timestamptz not null default now(),exam_date_confirmed_by uuid,exam_date_confirmed_at timestamptz,
 user_corrected boolean not null default false,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(user_id,semester_id,id),foreign key(user_id,semester_id) references public.semesters(user_id,id),
 check(reviewed_by=user_id),check(exam_date_confirmed_by is null or exam_date_confirmed_by=user_id),
 check(isfinite(starts_on) and isfinite(ends_on_exclusive) and ends_on_exclusive>starts_on),
 check(category not in ('exam','exam_period') or (exam_date_confirmed_by is not null and exam_date_confirmed_at is not null)),
 check(start_time is null or (extract(second from start_time)=0 and start_time<time '24:00')),
 check(end_time is null or (extract(second from end_time)=0 and end_time<time '24:00')),
 check(start_time is null or end_time is null or end_time>start_time)
);
create unique index academic_events_identity on public.academic_events
 (user_id,semester_id,lower(regexp_replace(btrim(title),'\s+',' ','g')),category,starts_on,ends_on_exclusive,start_time,end_time,lower(btrim(subject_label))) nulls not distinct;
create table public.event_candidates(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users on delete cascade,
 semester_id uuid not null,source_id uuid not null,run_id uuid not null,
 proposed jsonb,draft jsonb,page_number int not null check(page_number between 1 and 250),line_number int not null check(line_number>0),
 evidence_quote text,confidence double precision check(confidence between 0 and 1),method text not null check(method in ('pdf_text','ocr')),
 uncertainty jsonb not null default '[]',status text not null default 'pending' check(status in ('pending','deferred','rejected','accepted','merged','erased')),
 revision int not null default 1 check(revision>0),accepted_event_id uuid,reviewed_by uuid,reviewed_at timestamptz,
 unique(user_id,semester_id,source_id,run_id,id),unique(run_id,page_number,line_number),
 foreign key(user_id,semester_id,source_id,run_id) references public.extraction_runs(user_id,semester_id,source_id,id),
 foreign key(user_id,semester_id,accepted_event_id) references public.academic_events(user_id,semester_id,id) on delete set null(accepted_event_id),
 check(reviewed_by is null or reviewed_by=user_id),
 check(status='erased' or (proposed is not null and draft is not null and evidence_quote is not null)),
 check(jsonb_typeof(uncertainty)='array')
);
create table public.event_evidence(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,
 event_id uuid not null,source_id uuid not null,run_id uuid not null,candidate_id uuid not null,page_number int not null,line_number int not null,
 quote text,confidence double precision,method text not null,source_deleted boolean not null default false,source_deleted_at timestamptz,
 unique(event_id,candidate_id),
 foreign key(user_id,semester_id,event_id) references public.academic_events(user_id,semester_id,id) on delete cascade,
 foreign key(user_id,semester_id,source_id,run_id,candidate_id) references public.event_candidates(user_id,semester_id,source_id,run_id,id),
 check(not source_deleted or (quote is null and confidence is null and source_deleted_at is not null))
);
create table public.academic_review_actions(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,
 source_id uuid not null,candidate_id uuid,event_id uuid,event_ref uuid,event_revision int,operation_id uuid,
 action text not null check(action in ('accept','merge','reject','defer','source_detached','event_deleted')),
 reviewed_by uuid not null,created_at timestamptz not null default now(),
 foreign key(user_id,semester_id,source_id) references public.academic_sources(user_id,semester_id,id),
 foreign key(user_id,semester_id,event_id) references public.academic_events(user_id,semester_id,id) on delete set null(event_id),
 check(reviewed_by=user_id)
);
do $$ declare t text; begin
 foreach t in array array['extraction_runs','event_candidates','academic_events','event_evidence','academic_review_actions'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('create policy read_own on public.%I for select to authenticated using(user_id=auth.uid())',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to authenticated,service_role',t);
  execute format('create index on public.%I(user_id,semester_id)',t);
 end loop;
end $$;

create function public.m4b_validate_event_draft(d jsonb,accepting boolean) returns void
language plpgsql set search_path='' as $$
declare k text; v text;
begin
 if d is null or jsonb_typeof(d)<>'object'
 or exists(select 1 from jsonb_object_keys(d) field_key where field_key not in ('title','category','starts_on','ends_on_exclusive','description','start_time','end_time','venue','subject_label','exam_type'))
 or not(d ?& array['title','category','starts_on','ends_on_exclusive','description','start_time','end_time','venue','subject_label','exam_type'])
 then raise exception 'Unknown or missing event field' using errcode='22023'; end if;
 if jsonb_typeof(d->'title')<>'string' or length(btrim(d->>'title')) not between 1 and 300
 or jsonb_typeof(d->'description')<>'string' or length(d->>'description')>4000
 or not coalesce(d->>'category' in ('holiday','vacation','closure','exam','exam_period','semester_start','semester_end','semester_period','other'),false)
 then raise exception 'Invalid event title, category or description' using errcode='22023'; end if;
 foreach k in array array['starts_on','ends_on_exclusive'] loop
  v:=d->>k;
  if v is not null and (v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not isfinite(v::date)) then raise exception 'Invalid calendar date' using errcode='22023'; end if;
  if accepting and v is null then raise exception 'Confirm an explicit date before accepting' using errcode='22023'; end if;
 end loop;
 if d->>'starts_on' is not null and d->>'ends_on_exclusive' is not null and (d->>'ends_on_exclusive')::date<=(d->>'starts_on')::date
 then raise exception 'End date must follow start date' using errcode='22023'; end if;
 foreach k in array array['start_time','end_time'] loop
  if d->>k is not null and d->>k !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Use explicit 24-hour times' using errcode='22023'; end if;
 end loop;
 if d->>'start_time' is not null and d->>'end_time' is not null and (d->>'end_time')::time<=(d->>'start_time')::time then raise exception 'Invalid time interval' using errcode='22023'; end if;
 foreach k in array array['venue','subject_label','exam_type'] loop
  if d->k<>'null'::jsonb and (jsonb_typeof(d->k)<>'string' or length(d->>k)>300) then raise exception 'Invalid optional event detail' using errcode='22023'; end if;
 end loop;
end $$;

create function public.m4b_extraction_begin(p_owner uuid,p_source uuid,p_source_revision int,p_id uuid,p_provider text,p_version text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.academic_sources; r public.extraction_runs;
begin
 select * into s from public.academic_sources where id=p_source and user_id=p_owner for update;
 if not found or s.status<>'ready' or s.source_kind<>'document' then raise exception 'Unavailable document source' using errcode='42501'; end if;
 if p_source_revision is null or s.revision<>p_source_revision then raise exception 'Source revision conflict' using errcode='40001'; end if;
 select * into r from public.extraction_runs where id=p_id;
 if found then
  if r.user_id<>p_owner or r.source_id<>p_source then raise exception 'Run identity conflict' using errcode='40001'; end if;
  return to_jsonb(r)||jsonb_build_object('created',false);
 end if;
 update public.extraction_runs set status='failed',errors='["worker_interrupted"]',finished_at=now(),worker_nonce=null,revision=revision+1
 where user_id=p_owner and source_id=p_source and status='running' and deadline_at<now();
 select * into r from public.extraction_runs where user_id=p_owner and source_id=p_source and status='running';
 if found then return to_jsonb(r)||jsonb_build_object('created',false); end if;
 insert into public.extraction_runs(id,user_id,semester_id,source_id,source_revision,provider_id,provider_version,status,worker_nonce,deadline_at)
 values(p_id,p_owner,s.semester_id,p_source,s.revision,p_provider,p_version,'running',gen_random_uuid(),now()+interval '120 seconds') returning * into r;
 return to_jsonb(r)||jsonb_build_object('created',true);
end $$;

create function public.m4b_extraction_finish(p_owner uuid,p_run uuid,p_nonce uuid,p_pages jsonb,p_candidates jsonb,p_errors jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.extraction_runs; s public.academic_sources; c jsonb; page jsonb; result_status text;
begin
 select * into r from public.extraction_runs where id=p_run and user_id=p_owner;
 if not found then raise exception 'Unavailable extraction' using errcode='42501'; end if;
 select * into s from public.academic_sources where id=r.source_id and user_id=p_owner for update;
 select * into r from public.extraction_runs where id=p_run and user_id=p_owner for update;
 if r.status<>'running' then return to_jsonb(r); end if;
 if p_nonce is null or r.worker_nonce is distinct from p_nonce then raise exception 'Stale worker lease' using errcode='40001'; end if;
 if s.status<>'ready' or s.revision<>r.source_revision then
  update public.extraction_runs set status='cancelled',worker_nonce=null,finished_at=now(),errors='["source_retired"]',revision=revision+1 where id=p_run returning * into r;
  return to_jsonb(r);
 end if;
 if p_pages is null or jsonb_typeof(p_pages)<>'array' or jsonb_array_length(p_pages)>40
 or p_candidates is null or jsonb_typeof(p_candidates)<>'array' or jsonb_array_length(p_candidates)>300
 or p_errors is null or jsonb_typeof(p_errors)<>'array' or jsonb_array_length(p_errors)>50
 or exists(select 1 from jsonb_array_elements_text(p_errors) e where e !~ '^[a-z0-9_]{1,100}$')
 or exists(select 1 from jsonb_array_elements(p_pages) p where length(p->>'text')>50000 or (p->>'page')::int not between 1 and 250)
 or (select coalesce(sum(length(p->>'text')),0) from jsonb_array_elements(p_pages) p)>500000
 then raise exception 'Extraction output exceeds limits' using errcode='22023'; end if;
 if now()>r.deadline_at then p_errors:=p_errors||'["processing_timeout"]'::jsonb; end if;
 for c in select value from jsonb_array_elements(p_candidates) loop
  perform public.m4b_validate_event_draft(c->'proposed',false);
  select value into page from jsonb_array_elements(p_pages) where (value->>'page')::int=(c->>'page')::int;
  if page is null or nullif(c->>'quote','') is null or length(c->>'quote')>2000
  or position(c->>'quote' in split_part(replace(page->>'text',E'\r',''),E'\n',(c->>'line')::int))=0
  then raise exception 'Candidate evidence does not match the extracted page' using errcode='22023'; end if;
  insert into public.event_candidates(user_id,semester_id,source_id,run_id,proposed,draft,page_number,line_number,evidence_quote,confidence,method,uncertainty)
  values(p_owner,r.semester_id,r.source_id,r.id,c->'proposed',c->'proposed',(c->>'page')::int,(c->>'line')::int,c->>'quote',(c->>'confidence')::double precision,c->>'method',c->'uncertainty');
 end loop;
 result_status:=case when jsonb_array_length(p_pages)=0 then 'failed' when jsonb_array_length(p_errors)>0 then 'partial' else 'completed' end;
 update public.extraction_runs set status=result_status,pages=p_pages,errors=p_errors,candidate_count=jsonb_array_length(p_candidates),finished_at=now(),worker_nonce=null,revision=revision+1
 where id=p_run returning * into r;
 return to_jsonb(r);
end $$;

create function public.m4b_extraction_expire(p_owner uuid) returns int
language plpgsql security definer set search_path='' as $$
declare n int;
begin
 update public.extraction_runs set status='failed',errors='["worker_interrupted"]',worker_nonce=null,finished_at=now(),revision=revision+1
 where user_id=p_owner and status='running' and deadline_at<now();
 get diagnostics n=row_count;return n;
end $$;

create function public.m4b_review_candidates(p_owner uuid,p_run uuid,p_revision int,p_operation uuid,p_decisions jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.extraction_runs; s public.academic_sources; c public.event_candidates; e public.academic_events;
 decision jsonb; d jsonb; hash text; action text; merge_targets jsonb:='{}'; accepted int:=0; merged int:=0; rejected int:=0; deferred int:=0; result jsonb;
begin
 select * into r from public.extraction_runs where id=p_run and user_id=p_owner;
 if not found then raise exception 'Unavailable review' using errcode='42501'; end if;
 select * into s from public.academic_sources where id=r.source_id and user_id=p_owner for update;
 select * into r from public.extraction_runs where id=p_run and user_id=p_owner for update;
 if s.status<>'ready' or r.status not in ('completed','partial') then raise exception 'Source or extraction is no longer reviewable' using errcode='55000'; end if;
 hash:=encode(sha256(convert_to(p_decisions::text,'UTF8')),'hex');
 if p_operation is not null and r.last_operation_id=p_operation then
  if r.last_review_hash is distinct from hash then raise exception 'Operation reused with different decisions' using errcode='40001'; end if;
  return r.last_review_result;
 end if;
 if p_operation is null or p_revision is null or r.revision<>p_revision then raise exception 'Review revision conflict' using errcode='40001'; end if;
 if p_decisions is null or jsonb_typeof(p_decisions)<>'array' or jsonb_array_length(p_decisions) not between 1 and 300
 or exists(select 1 from jsonb_array_elements(p_decisions) x group by x->>'candidate_id' having count(*)>1)
 then raise exception 'Invalid review decisions' using errcode='22023'; end if;
 -- Serialize duplicate checks for this owner's semester, including candidates from other sources.
 perform 1 from public.semesters where id=r.semester_id and user_id=p_owner for update;
 for decision in select value from jsonb_array_elements(p_decisions) loop
  if exists(select 1 from jsonb_object_keys(decision) k where k not in ('candidate_id','expected_revision','action','draft','evidence_reviewed','exam_date_confirmed','distinct_confirmed','target_event_id','expected_event_revision'))
  then raise exception 'Protected review field' using errcode='22023'; end if;
  action:=decision->>'action';
  if not coalesce(action in ('keep','accept','reject','defer','merge'),false) then raise exception 'Invalid review action' using errcode='22023'; end if;
  select * into c from public.event_candidates where id=(decision->>'candidate_id')::uuid and user_id=p_owner and run_id=r.id for update;
  if not found or (decision->>'expected_revision')::int is distinct from c.revision then raise exception 'Candidate revision conflict' using errcode='40001'; end if;
  if action='keep' then continue; end if;
  if c.status not in ('pending','deferred','rejected') then raise exception 'Candidate was already decided' using errcode='40001'; end if;
  d:=decision->'draft';perform public.m4b_validate_event_draft(d,action in ('accept','merge'));
  e:=null;
  if action in ('accept','merge') then
   if decision->'evidence_reviewed' is distinct from 'true'::jsonb then raise exception 'Review source evidence before acceptance' using errcode='22023'; end if;
   if d->>'category' in ('exam','exam_period') and decision->'exam_date_confirmed' is distinct from 'true'::jsonb
   then raise exception 'Explicit exam-date confirmation required' using errcode='22023'; end if;
   if action='merge' then
    select * into e from public.academic_events where id=(decision->>'target_event_id')::uuid and user_id=p_owner and semester_id=r.semester_id for update;
    if not found or (decision->>'expected_event_revision')::int is distinct from coalesce((merge_targets->e.id::text->>'base')::int,e.revision)
     or e.revision<>coalesce((merge_targets->e.id::text->>'current')::int,e.revision) then raise exception 'Merge target revision conflict' using errcode='40001'; end if;
    if e.category<>d->>'category' or e.starts_on<>(d->>'starts_on')::date or e.ends_on_exclusive<>(d->>'ends_on_exclusive')::date
    then raise exception 'Merge requires matching category and confirmed dates; target values are not overwritten' using errcode='22023'; end if;
    update public.academic_events set revision=revision+1,updated_at=now() where id=e.id returning * into e;
    merge_targets:=jsonb_set(merge_targets,array[e.id::text],jsonb_build_object('base',(decision->>'expected_event_revision')::int,'current',e.revision));
    merged:=merged+1;
   else
    if exists(select 1 from public.academic_events where user_id=p_owner and semester_id=r.semester_id and category=d->>'category'
     and ((starts_on=(d->>'starts_on')::date and ends_on_exclusive=(d->>'ends_on_exclusive')::date)
      or lower(regexp_replace(btrim(title),'\s+',' ','g'))=lower(regexp_replace(btrim(d->>'title'),'\s+',' ','g'))))
     and decision->'distinct_confirmed' is distinct from 'true'::jsonb
    then raise exception 'Possible duplicate; merge or explicitly confirm a distinct event' using errcode='23505'; end if;
    insert into public.academic_events(user_id,semester_id,title,category,starts_on,ends_on_exclusive,description,start_time,end_time,venue,subject_label,exam_type,reviewed_by,exam_date_confirmed_by,exam_date_confirmed_at,user_corrected)
    values(p_owner,r.semester_id,btrim(d->>'title'),d->>'category',(d->>'starts_on')::date,(d->>'ends_on_exclusive')::date,d->>'description',(d->>'start_time')::time,(d->>'end_time')::time,d->>'venue',d->>'subject_label',d->>'exam_type',p_owner,
     case when d->>'category' in ('exam','exam_period') then p_owner end,case when d->>'category' in ('exam','exam_period') then now() end,d is distinct from c.proposed) returning * into e;
    accepted:=accepted+1;
   end if;
   insert into public.event_evidence(user_id,semester_id,event_id,source_id,run_id,candidate_id,page_number,line_number,quote,confidence,method)
   values(p_owner,r.semester_id,e.id,r.source_id,r.id,c.id,c.page_number,c.line_number,c.evidence_quote,c.confidence,c.method);
  elsif action='reject' then rejected:=rejected+1;else deferred:=deferred+1;
  end if;
  update public.event_candidates set draft=d,status=case action when 'accept' then 'accepted' when 'merge' then 'merged' when 'reject' then 'rejected' else 'deferred' end,
   revision=revision+1,accepted_event_id=e.id,reviewed_by=p_owner,reviewed_at=now() where id=c.id;
  insert into public.academic_review_actions(user_id,semester_id,source_id,candidate_id,event_id,event_ref,event_revision,operation_id,action,reviewed_by)
  values(p_owner,r.semester_id,r.source_id,c.id,e.id,e.id,e.revision,p_operation,action,p_owner);
 end loop;
 result:=jsonb_build_object('accepted',accepted,'merged',merged,'rejected',rejected,'deferred',deferred);
 update public.extraction_runs set revision=revision+1,last_operation_id=p_operation,last_review_hash=hash,last_review_result=result where id=r.id;
 return result;
end $$;

create function public.m4b_source_deletion_plan(p_owner uuid,p_source uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.academic_sources; events jsonb;
begin
 select * into s from public.academic_sources where id=p_source and user_id=p_owner;
 if not found then raise exception 'Unavailable source' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('supporting_sources',
  (select count(distinct x.source_id) from public.event_evidence x where x.event_id=e.id and not x.source_deleted)) order by e.id),'[]')
 into events from public.academic_events e where e.user_id=p_owner and exists(select 1 from public.event_evidence x where x.event_id=e.id and x.source_id=p_source and not x.source_deleted);
 return jsonb_build_object('source_id',p_source,'source_revision',s.revision,'events',events);
end $$;

-- P3's lifecycle is expanded below; its migration file and Storage contracts stay untouched.
create function public.m4b_retire_source(p_owner uuid,p_id uuid,p_revision int,p_phase text,p_event_action text,p_event_revisions jsonb,p_delete_shared boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.academic_sources; retired_event public.academic_events; expected jsonb;
begin
 select * into s from public.academic_sources where id=p_id and user_id=p_owner for update;
 if not found then raise exception 'Unavailable source' using errcode='42501'; end if;
 if s.status='deleted' and p_phase in ('request','complete') then return to_jsonb(s); end if;
 if p_revision is null or s.revision<>p_revision then raise exception 'Revision conflict; reload sources' using errcode='40001'; end if;
 if p_phase='request' then
  if s.status='deleted' then return to_jsonb(s); end if;
  if s.status not in ('deleting','cleanup_failed') then
   if p_event_action not in ('keep','delete') or p_event_action is null then raise exception 'Choose keep or delete for accepted events' using errcode='22023'; end if;
   perform 1 from public.academic_events e where e.user_id=p_owner and exists(
    select 1 from public.event_evidence x where x.event_id=e.id and x.source_id=p_id and not x.source_deleted) order by e.id for update;
   select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'revision',e.revision) order by e.id),'[]') into expected
    from public.academic_events e where e.user_id=p_owner and exists(
     select 1 from public.event_evidence x where x.event_id=e.id and x.source_id=p_id and not x.source_deleted);
   if p_event_revisions is null or p_event_revisions is distinct from expected then
    raise exception 'Accepted events changed; review the deletion plan again' using errcode='40001';
   end if;
   for retired_event in select * from public.academic_events where id in(
    select event_id from public.event_evidence where user_id=p_owner and source_id=p_id and not source_deleted) order by id loop
    if p_event_action='delete' then
     if (select count(distinct source_id) from public.event_evidence where event_id=retired_event.id and not source_deleted)>1 and not coalesce(p_delete_shared,false)
     then raise exception 'Explicit confirmation required to delete events supported by other sources' using errcode='22023'; end if;
     update public.extraction_runs set revision=revision+1,last_operation_id=null,last_review_hash=null,last_review_result=null where id in(
      select run_id from public.event_candidates where accepted_event_id=retired_event.id);
     update public.event_candidates set accepted_event_id=null,status=case when status='erased' then 'erased' else 'deferred' end,revision=revision+1 where accepted_event_id=retired_event.id;
     insert into public.academic_review_actions(user_id,semester_id,source_id,event_id,event_ref,event_revision,action,reviewed_by)
      values(p_owner,s.semester_id,p_id,retired_event.id,retired_event.id,retired_event.revision,'event_deleted',p_owner);
     delete from public.academic_events where id=retired_event.id and user_id=p_owner;
    else
     update public.academic_events set revision=revision+1,updated_at=now() where id=retired_event.id;
     insert into public.academic_review_actions(user_id,semester_id,source_id,event_id,event_ref,event_revision,action,reviewed_by)
      values(p_owner,s.semester_id,p_id,retired_event.id,retired_event.id,retired_event.revision+1,'source_detached',p_owner);
    end if;
   end loop;
  end if;
  update public.event_evidence set quote=null,confidence=null,source_deleted=true,source_deleted_at=coalesce(source_deleted_at,now())
   where user_id=p_owner and source_id=p_id;
  update public.event_candidates set proposed=null,draft=null,evidence_quote=null,confidence=null,uncertainty='["source_deleted"]',
   status='erased',revision=revision+1 where user_id=p_owner and source_id=p_id and status<>'erased';
  update public.extraction_runs set status=case when status='running' then 'cancelled' else 'erased' end,pages='[]',
   errors='["source_deleted"]',worker_nonce=null,finished_at=coalesce(finished_at,now()),revision=revision+1,
   last_operation_id=null,last_review_hash=null,last_review_result=null where user_id=p_owner and source_id=p_id and status not in ('cancelled','erased');

  update public.academic_sources set status='deleting',revision=revision+1,updated_at=now() where id=p_id returning * into s;
  -- Delete unaccepted derived payloads; keep minimal committed import provenance and live classes.
  delete from public.timetable_import_rows where user_id=p_owner and batch_id in
   (select id from public.timetable_import_batches where user_id=p_owner and source_id=p_id);
  update public.timetable_import_batches set status='discarded',revision=revision+1
   where user_id=p_owner and source_id=p_id and status='staged';
 elsif p_phase='failed' and s.status in ('deleting','cleanup_failed') then
  update public.academic_sources set status='cleanup_failed',revision=revision+1,updated_at=now() where id=p_id returning * into s;
 elsif p_phase='complete' and s.status in ('deleting','cleanup_failed','deleted') then
  if s.upload_lease_until>now() then return to_jsonb(s); end if;
  update public.academic_sources set status='deleted',original_filename=null,sha256=null,size_bytes=null,mime_type=null,
  revision=revision+1,updated_at=now(),deleted_at=coalesce(deleted_at,now()) where id=p_id returning * into s;
 else raise exception 'Invalid deletion transition' using errcode='22023';
 end if;
 return to_jsonb(s);
end $$;


create or replace function public.m4b_source_delete(p_owner uuid,p_id uuid,p_revision int,p_phase text) returns jsonb
language sql security definer set search_path='' as $$
 select public.m4b_retire_source(p_owner,p_id,p_revision,p_phase,'keep','[]'::jsonb,false)
$$;
revoke all on function public.m4b_validate_event_draft(jsonb,boolean) from public,anon,authenticated,service_role;
do $$ declare sig text; begin
 foreach sig in array array[
  'm4b_extraction_begin(uuid,uuid,int,uuid,text,text)','m4b_extraction_finish(uuid,uuid,uuid,jsonb,jsonb,jsonb)',
  'm4b_extraction_expire(uuid)','m4b_review_candidates(uuid,uuid,int,uuid,jsonb)',
  'm4b_source_deletion_plan(uuid,uuid)','m4b_retire_source(uuid,uuid,int,text,text,jsonb,boolean)'] loop
  execute 'revoke all on function public.'||sig||' from public,anon,authenticated,service_role';
  execute 'grant execute on function public.'||sig||' to service_role';
 end loop;
end $$;
commit;
