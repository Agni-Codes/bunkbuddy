-- D4 / M4b P5. Additive forward migration after D3; never apply from CI or a web build.
begin;
alter table public.academic_events add column calendar_status text not null default 'active' check(calendar_status in ('active','withdrawn'));
drop index public.academic_events_identity;
create unique index academic_events_identity on public.academic_events
 (user_id,semester_id,lower(regexp_replace(btrim(title),'\s+',' ','g')),category,starts_on,ends_on_exclusive,start_time,end_time,lower(btrim(subject_label)))
 nulls not distinct where calendar_status='active';

create table public.calendar_source_families(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,
 root_source_id uuid not null unique,current_source_id uuid not null,revision int not null default 1 check(revision>0),created_at timestamptz not null default now(),
 unique(user_id,semester_id,id),
 foreign key(user_id,semester_id,root_source_id) references public.academic_sources(user_id,semester_id,id),
 foreign key(user_id,semester_id,current_source_id) references public.academic_sources(user_id,semester_id,id)
);
create table public.calendar_source_versions(
 user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,family_id uuid not null,source_id uuid primary key,
 parent_source_id uuid,version_number int not null check(version_number>0),document_sha text check(document_sha ~ '^[a-f0-9]{64}$'),created_at timestamptz not null default now(),
 unique(user_id,semester_id,family_id,source_id),unique(family_id,version_number),
 foreign key(user_id,semester_id,family_id) references public.calendar_source_families(user_id,semester_id,id),
 foreign key(user_id,semester_id,source_id) references public.academic_sources(user_id,semester_id,id),
 foreign key(user_id,semester_id,family_id,parent_source_id) references public.calendar_source_versions(user_id,semester_id,family_id,source_id)
);
create unique index calendar_version_digest on public.calendar_source_versions(family_id,document_sha) where document_sha is not null;
create table public.calendar_event_links(
 user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,family_id uuid not null,event_id uuid not null,
 observed_source_id uuid,observed_run_id uuid,observed_candidate_id uuid,
 primary key(family_id,event_id),
 foreign key(user_id,semester_id,family_id) references public.calendar_source_families(user_id,semester_id,id),
 foreign key(user_id,semester_id,event_id) references public.academic_events(user_id,semester_id,id) on delete cascade,
 foreign key(user_id,semester_id,observed_source_id,observed_run_id,observed_candidate_id) references public.event_candidates(user_id,semester_id,source_id,run_id,id)
);
create table public.calendar_reimports(
 id uuid primary key,user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,family_id uuid not null,
 base_source_id uuid not null,source_id uuid not null unique,base_family_revision int not null check(base_family_revision>0),
 revision int not null default 1 check(revision>0),run_id uuid,
 status text not null default 'uploading' check(status in ('uploading','queued','extracting','ready','failed','applied','cancelled')),
 staged_signature text,errors jsonb not null default '[]',created_at timestamptz not null default now(),applied_at timestamptz,
 summary jsonb,last_operation_id uuid,last_review_hash text,last_result jsonb,
 unique(user_id,semester_id,id),
 foreign key(user_id,semester_id,family_id) references public.calendar_source_families(user_id,semester_id,id),
 foreign key(user_id,semester_id,base_source_id) references public.academic_sources(user_id,semester_id,id),
 foreign key(user_id,semester_id,source_id) references public.academic_sources(user_id,semester_id,id),
 foreign key(user_id,semester_id,source_id,run_id) references public.extraction_runs(user_id,semester_id,source_id,id)
);
create unique index calendar_one_open_import on public.calendar_reimports(family_id) where status in ('uploading','queued','extracting','ready');
create table public.calendar_changes(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,batch_id uuid not null,
 source_id uuid not null,run_id uuid not null,candidate_id uuid,event_id uuid,before_event jsonb,ordinal int not null check(ordinal between 1 and 900),
 kind text not null check(kind in ('added','changed','removed','unchanged','ambiguous','duplicate')),changed_fields jsonb not null,flags jsonb not null,options jsonb not null,reason text not null,
 revision int not null default 1 check(revision>0),decision jsonb,reviewed_by uuid,reviewed_at timestamptz,
 unique(batch_id,ordinal),unique(batch_id,candidate_id),unique(batch_id,event_id),
 foreign key(user_id,semester_id,batch_id) references public.calendar_reimports(user_id,semester_id,id),
 foreign key(user_id,semester_id,source_id,run_id,candidate_id) references public.event_candidates(user_id,semester_id,source_id,run_id,id),
 foreign key(user_id,semester_id,event_id) references public.academic_events(user_id,semester_id,id) on delete set null(event_id),
 check(reviewed_by is null or reviewed_by=user_id)
);
create table public.academic_event_history(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,
 event_id uuid,event_ref uuid not null,event_revision int not null,batch_id uuid,action text not null,before_value jsonb,after_value jsonb,
 reviewed_by uuid not null,created_at timestamptz not null default now(),
 foreign key(user_id,semester_id) references public.semesters(user_id,id),
 foreign key(user_id,semester_id,event_id) references public.academic_events(user_id,semester_id,id) on delete set null(event_id),
 foreign key(user_id,semester_id,batch_id) references public.calendar_reimports(user_id,semester_id,id),check(reviewed_by=user_id)
);
create table public.calendar_import_actions(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users on delete cascade,semester_id uuid not null,batch_id uuid not null,
 change_ref uuid,operation_id uuid,action text not null,resolution text,event_ref uuid,event_revision int,exam_date_confirmed boolean not null default false,removal_confirmed boolean not null default false,identity_confirmed boolean not null default false,applied boolean not null default false,reviewed_by uuid not null,created_at timestamptz not null default now(),
 foreign key(user_id,semester_id,batch_id) references public.calendar_reimports(user_id,semester_id,id),check(reviewed_by=user_id)
);

do $$ declare t text; begin
 foreach t in array array['calendar_source_families','calendar_source_versions','calendar_event_links','calendar_reimports','calendar_changes','academic_event_history','calendar_import_actions'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('create policy read_own on public.%I for select to authenticated using(user_id=auth.uid())',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to authenticated,service_role',t);
  execute format('create index on public.%I(user_id,semester_id)',t);
 end loop;
end $$;

-- Canonical accepted values are history; source quotations/proposals remain solely in D3.
insert into public.academic_event_history(user_id,semester_id,event_id,event_ref,event_revision,action,after_value,reviewed_by)
 select user_id,semester_id,id,id,revision,'baseline',to_jsonb(e),user_id from public.academic_events e;
create function public.m4b_event_history_trigger() returns trigger language plpgsql security definer set search_path='' as $$
declare b uuid; action_name text;
begin
 if TG_OP='DELETE' then
  if not exists(select 1 from auth.users where id=old.user_id) then return old;end if;
  update public.academic_event_history set before_value=null,after_value=null where event_ref=old.id;
  update public.calendar_changes set before_event=null,decision=null,revision=revision+1
   where event_id=old.id or before_event->>'id'=old.id::text or decision->>'target_event_id'=old.id::text;
  update public.extraction_runs set revision=revision+1,last_operation_id=null,last_review_hash=null,last_review_result=null
   where id in(select run_id from public.event_candidates where accepted_event_id=old.id);
  update public.event_candidates set accepted_event_id=null,status=case when status='erased' then 'erased' else 'deferred' end,revision=revision+1 where accepted_event_id=old.id;
  if exists(select 1 from auth.users where id=old.user_id) then
   insert into public.academic_event_history(user_id,semester_id,event_ref,event_revision,action,reviewed_by)
    values(old.user_id,old.semester_id,old.id,old.revision,'event_deleted',old.user_id);end if;
  return old;
 end if;
 if nullif(current_setting('bunkbuddy.reimport_batch',true),'') is not null then
  select id into b from public.calendar_reimports where id=current_setting('bunkbuddy.reimport_batch',true)::uuid and user_id=new.user_id and semester_id=new.semester_id;
 end if;
 action_name:=case when TG_OP='INSERT' then 'add' when old.calendar_status<>new.calendar_status then case new.calendar_status when 'withdrawn' then 'withdraw' else 'restore' end else 'update' end;
 insert into public.academic_event_history(user_id,semester_id,event_id,event_ref,event_revision,batch_id,action,before_value,after_value,reviewed_by)
 values(new.user_id,new.semester_id,new.id,new.id,new.revision,b,action_name,case when TG_OP='UPDATE' then to_jsonb(old) end,to_jsonb(new),new.user_id);
 return new;
end $$;
create trigger m4b_event_history after insert or update on public.academic_events for each row execute function public.m4b_event_history_trigger();
create trigger m4b_event_erase before delete on public.academic_events for each row execute function public.m4b_event_history_trigger();

create function public.m4b_reimport_source_trigger() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='ready' and old.status='uploading' then
  update public.calendar_reimports set status='queued',revision=revision+1 where source_id=new.id and status='uploading';
 elsif new.status='failed' and old.status='uploading' then
  update public.calendar_reimports set status='failed',errors='["upload_failed"]',revision=revision+1 where source_id=new.id and status='uploading';
 elsif new.status in ('deleting','cleanup_failed','deleted') and old.status not in ('deleting','cleanup_failed','deleted') then
  update public.calendar_source_versions set document_sha=null where source_id=new.id;
  update public.calendar_changes set before_event=null,decision=null,flags='["source_deleted"]',revision=revision+1
   where batch_id in(select id from public.calendar_reimports where source_id=new.id or base_source_id=new.id);
  update public.calendar_reimports set staged_signature=null where source_id=new.id or base_source_id=new.id;
  update public.calendar_reimports set status='cancelled',staged_signature=null,errors='["source_deleted"]',revision=revision+1,last_review_hash=null,last_result=null,last_operation_id=null
   where (source_id=new.id or base_source_id=new.id) and status not in ('applied','cancelled');
  update public.calendar_source_families set revision=revision+1 where id in(select family_id from public.calendar_source_versions where source_id=new.id);
 end if;
 return new;
end $$;
create trigger m4b_reimport_source after update of status on public.academic_sources for each row execute function public.m4b_reimport_source_trigger();

-- Keep the P4 entry point and grants; revised versions use the stricter comparison workflow.
alter function public.m4b_review_candidates(uuid,uuid,int,uuid,jsonb) rename to m4b_p4_review_candidates;
revoke all on function public.m4b_p4_review_candidates(uuid,uuid,int,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.m4b_review_candidates(p_owner uuid,p_run uuid,p_revision int,p_operation uuid,p_decisions jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s uuid; v public.calendar_source_versions; f public.calendar_source_families;
begin
 select source_id into s from public.extraction_runs where id=p_run and user_id=p_owner;
 select * into v from public.calendar_source_versions where source_id=s;
 if found then
  select * into f from public.calendar_source_families where id=v.family_id for update;
  if v.parent_source_id is not null or f.current_source_id<>s or exists(select 1 from public.calendar_reimports where family_id=f.id and status in ('uploading','queued','extracting','ready'))
  then raise exception 'Use the revised-calendar comparison; existing accepted events were preserved' using errcode='55000'; end if;
 end if;
 if exists(select 1 from jsonb_array_elements(p_decisions) d join public.academic_events e on e.id=(d->>'target_event_id')::uuid where e.calendar_status='withdrawn')
 then raise exception 'A withdrawn event must be explicitly restored through comparison' using errcode='55000'; end if;
 return public.m4b_p4_review_candidates(p_owner,p_run,p_revision,p_operation,p_decisions);
end $$;
revoke all on function public.m4b_review_candidates(uuid,uuid,int,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.m4b_review_candidates(uuid,uuid,int,uuid,jsonb) to service_role;

create function public.m4b_reimport_begin(p_owner uuid,p_id uuid,p_parent uuid,p_source_revision int,p_family_revision int,p_filename text,p_mime text,p_size bigint,p_sha text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.academic_sources; f public.calendar_source_families; v public.calendar_source_versions; b public.calendar_reimports; raw jsonb; existing public.academic_sources;
begin
 select * into s from public.academic_sources where id=p_parent and user_id=p_owner for update;
 if not found or s.status<>'ready' or s.source_kind<>'document' then raise exception 'Unavailable original source' using errcode='42501'; end if;
 select * into v from public.calendar_source_versions where source_id=s.id and user_id=p_owner;
 if found then select * into f from public.calendar_source_families where id=v.family_id for update;
 else
  if p_family_revision is distinct from 0 then raise exception 'Source family changed; refresh sources' using errcode='40001'; end if;
  insert into public.calendar_source_families(user_id,semester_id,root_source_id,current_source_id) values(p_owner,s.semester_id,s.id,s.id) returning * into f;
  insert into public.calendar_source_versions(user_id,semester_id,family_id,source_id,version_number,document_sha) values(p_owner,s.semester_id,f.id,s.id,1,s.sha256);
 end if;
 select * into existing from public.academic_sources where id=p_id;
 if found and (existing.user_id<>p_owner or existing.sha256 is distinct from p_sha or not exists(select 1 from public.calendar_source_versions where source_id=p_id and family_id=f.id))
 then raise exception 'Import identity conflict' using errcode='40001'; end if;
 select * into v from public.calendar_source_versions where family_id=f.id and document_sha=p_sha;
 if found then
  select * into existing from public.academic_sources where id=v.source_id;
  select * into b from public.calendar_reimports where source_id=v.source_id;
  return jsonb_build_object('source',to_jsonb(existing),'family',to_jsonb(f),'batch',case when b.id is not null then to_jsonb(b) end,'created',false);
 end if;
 if p_source_revision is null or p_source_revision<>s.revision or f.current_source_id<>s.id
 or p_family_revision is null or (p_family_revision<>f.revision and not(p_family_revision=0 and f.revision=1))
 then raise exception 'Source or family revision conflict; use the current version' using errcode='40001'; end if;
 if exists(select 1 from public.calendar_reimports where family_id=f.id and status in ('uploading','queued','extracting','ready'))
 then raise exception 'Resolve the existing comparison before another revision' using errcode='40001'; end if;
 -- Capture initial accepted identities; refresh root links if initial P4 review continued after a failed import.
 insert into public.calendar_event_links(user_id,semester_id,family_id,event_id,observed_source_id,observed_run_id,observed_candidate_id)
 select distinct on(e.id) p_owner,s.semester_id,f.id,e.id,x.source_id,x.run_id,x.candidate_id
 from public.academic_events e join public.event_evidence x on x.event_id=e.id
 where x.user_id=p_owner and x.source_id=f.root_source_id and not x.source_deleted
 order by e.id,x.id on conflict(family_id,event_id) do nothing;
 if (select count(*) from public.calendar_event_links where family_id=f.id)>600 then raise exception 'Calendar exceeds comparison event limit' using errcode='22023'; end if;
 raw:=public.m4b_source_begin(p_owner,p_id,s.semester_id,'document',p_filename,p_mime,p_size,p_sha);
 if not coalesce((raw->>'created')::boolean,false) then raise exception 'Retired or failed upload; choose a new upload identity' using errcode='40001'; end if;
 update public.calendar_source_families set revision=revision+1 where id=f.id returning * into f;
 insert into public.calendar_source_versions(user_id,semester_id,family_id,source_id,parent_source_id,version_number,document_sha)
 values(p_owner,s.semester_id,f.id,p_id,s.id,(select max(version_number)+1 from public.calendar_source_versions where family_id=f.id),p_sha);
 insert into public.calendar_reimports(id,user_id,semester_id,family_id,base_source_id,source_id,base_family_revision)
 values(p_id,p_owner,s.semester_id,f.id,s.id,p_id,f.revision) returning * into b;
 return jsonb_build_object('source',raw,'family',to_jsonb(f),'batch',to_jsonb(b),'created',true);
end $$;

create function public.m4b_reimport_refresh(p_owner uuid,p_batch uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b public.calendar_reimports; r public.extraction_runs;
begin
 select * into b from public.calendar_reimports where id=p_batch and user_id=p_owner for update;
 if not found then raise exception 'Unavailable comparison' using errcode='42501'; end if;
 select * into r from public.extraction_runs where id=b.run_id and user_id=p_owner;
 if b.status in ('queued','extracting') and r.status in ('completed','partial','failed','cancelled','erased') then
  update public.calendar_reimports set status=case when r.status in ('completed','partial') then 'ready' when r.status='failed' then 'failed' else 'cancelled' end,
   errors=r.errors,revision=revision+1 where id=b.id returning * into b;
 end if;
 return to_jsonb(b);
end $$;

create function public.m4b_reimport_prepare_run(p_owner uuid,p_batch uuid,p_revision int,p_run uuid,p_discard boolean,p_provider text,p_version text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.calendar_reimports; f public.calendar_source_families; s public.academic_sources; reserved jsonb;
begin
 select * into b from public.calendar_reimports where id=p_batch and user_id=p_owner;
 if not found then raise exception 'Unavailable comparison' using errcode='42501'; end if;
 select * into f from public.calendar_source_families where id=b.family_id for update;
 select * into s from public.academic_sources where id=b.source_id and user_id=p_owner for update;
 select * into b from public.calendar_reimports where id=p_batch for update;
 if s.status<>'ready' or not exists(select 1 from public.academic_sources where id=b.base_source_id and status='ready') then raise exception 'Source retired' using errcode='55000'; end if;
 if b.run_id=p_run and b.status in ('extracting','ready') then return jsonb_build_object('batch',to_jsonb(b),'run',(select to_jsonb(r)||jsonb_build_object('created',false) from public.extraction_runs r where id=b.run_id)); end if;
 if b.status not in ('queued','failed','ready') or b.revision is distinct from p_revision or f.current_source_id<>b.base_source_id or (f.revision<>b.base_family_revision and b.staged_signature is not null and not coalesce(p_discard,false))
 or exists(select 1 from public.calendar_reimports where family_id=f.id and id<>b.id and status in ('uploading','queued','extracting','ready'))
 then raise exception 'Comparison changed or a newer import exists' using errcode='40001'; end if;
 if exists(select 1 from public.calendar_changes where batch_id=b.id) and not coalesce(p_discard,false) then raise exception 'Explicitly discard the saved comparison before re-extraction' using errcode='55000'; end if;
 -- The run reservation is inserted by the unchanged D3 provider entry point, in this same transaction.
 reserved:=public.m4b_extraction_begin(p_owner,s.id,s.revision,p_run,p_provider,p_version);
 -- Jobs.start sees created=false for an existing run. The API dispatches via the reserved nonce, not another lease.
 delete from public.calendar_changes where batch_id=b.id;
 update public.calendar_reimports set base_family_revision=f.revision,status='extracting',run_id=(reserved->>'id')::uuid,staged_signature=null,errors='[]',revision=revision+1,
 last_operation_id=null,last_review_hash=null,last_result=null where id=b.id returning * into b;
 return jsonb_build_object('batch',to_jsonb(b),'run',reserved);
end $$;

create function public.m4b_reimport_context(p_owner uuid,p_batch uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b public.calendar_reimports; f public.calendar_source_families; s public.academic_sources; previous public.academic_sources; r public.extraction_runs;
 baseline jsonb; catalog jsonb; candidates jsonb; payload jsonb;
begin
 select * into b from public.calendar_reimports where id=p_batch and user_id=p_owner;
 if not found then raise exception 'Unavailable comparison' using errcode='42501'; end if;
 select * into f from public.calendar_source_families where id=b.family_id;
 select * into s from public.academic_sources where id=b.source_id;
 select * into previous from public.academic_sources where id=b.base_source_id;
 select * into r from public.extraction_runs where id=b.run_id;
 if (select count(*) from public.calendar_event_links where family_id=f.id)>600 or (select count(*) from public.academic_events where user_id=p_owner and semester_id=b.semester_id)>2000
 then raise exception 'Comparison scope exceeds configured limit' using errcode='22023'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('event',to_jsonb(e),'previous',c.proposed,'previous_source_id',l.observed_source_id,
 'shared_sources',(select count(distinct x.source_id) from public.event_evidence x where x.event_id=e.id and not x.source_deleted),'shared_event',(exists(select 1 from public.calendar_event_links other_link where other_link.event_id=e.id and other_link.family_id<>f.id)
 or exists(select 1 from public.event_evidence other_evidence where other_evidence.event_id=e.id and not other_evidence.source_deleted
 and not exists(select 1 from public.calendar_source_versions other_version where other_version.source_id=other_evidence.source_id and other_version.family_id=f.id)))) order by e.id),'[]')
 into baseline from public.calendar_event_links l join public.academic_events e on e.id=l.event_id
 left join public.event_candidates c on c.id=l.observed_candidate_id where l.family_id=f.id;
 select coalesce(jsonb_agg(to_jsonb(e) order by id),'[]') into catalog from public.academic_events e where user_id=p_owner and semester_id=b.semester_id;
 select coalesce(jsonb_agg(to_jsonb(c) order by page_number,line_number,id),'[]') into candidates from public.event_candidates c where run_id=b.run_id;
 payload:=jsonb_build_object('family',to_jsonb(f),'source',to_jsonb(s),'previous_source',to_jsonb(previous),'run',case when r.id is not null then to_jsonb(r) end,
 'candidates',candidates,'baseline',baseline,'catalog',catalog);
 return payload||jsonb_build_object('batch',to_jsonb(b),'signature',encode(sha256(convert_to(payload::text,'UTF8')),'hex'));
end $$;

create function public.m4b_reimport_stage(p_owner uuid,p_batch uuid,p_revision int,p_signature text,p_rows jsonb,p_rebuild boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.calendar_reimports; f public.calendar_source_families; ctx jsonb; row_data jsonb; c public.event_candidates; e public.academic_events; n int:=0;
begin
 select * into b from public.calendar_reimports where id=p_batch and user_id=p_owner;
 if not found then raise exception 'Unavailable comparison' using errcode='42501'; end if;
 select * into f from public.calendar_source_families where id=b.family_id for update;
 perform 1 from public.academic_sources where id in (b.base_source_id,b.source_id) order by id for update;
 select * into b from public.calendar_reimports where id=p_batch for update;
 ctx:=public.m4b_reimport_context(p_owner,p_batch);
 if b.status<>'ready' or b.revision is distinct from p_revision or f.current_source_id<>b.base_source_id or (f.revision<>b.base_family_revision and b.staged_signature is not null and not coalesce(p_rebuild,false)) or ctx->>'signature' is distinct from p_signature
 or ctx->'source'->>'status'<>'ready' or ctx->'previous_source'->>'status'<>'ready'
 then raise exception 'Comparison inputs changed; rebuild explicitly' using errcode='40001'; end if;
 if b.staged_signature is not null and not coalesce(p_rebuild,false) then raise exception 'Explicitly discard saved comparison decisions before rebuilding' using errcode='55000'; end if;
 if p_rows is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>900
 or (select count(*) from jsonb_array_elements(p_rows) x where x->>'candidate_id' is not null)<>(select count(*) from public.event_candidates where run_id=b.run_id and status<>'erased')
 or exists(select 1 from public.event_candidates candidate_row where candidate_row.run_id=b.run_id and not exists(select 1 from jsonb_array_elements(p_rows) x where x->>'candidate_id'=candidate_row.id::text))
 or exists(select 1 from public.calendar_event_links l where l.family_id=f.id and not exists(select 1 from jsonb_array_elements(p_rows) x where x->>'event_id'=l.event_id::text))
 then raise exception 'Incomplete comparison rows' using errcode='22023'; end if;
 delete from public.calendar_changes where batch_id=b.id;
 for row_data in select value from jsonb_array_elements(p_rows) loop
  n:=n+1;c:=null;e:=null;
  if exists(select 1 from jsonb_object_keys(row_data) k where k not in ('candidate_id','event_id','kind','changed_fields','flags','options','reason'))
   or jsonb_typeof(row_data->'flags')<>'array' or jsonb_typeof(row_data->'changed_fields')<>'array' or jsonb_typeof(row_data->'options')<>'array'
   or jsonb_array_length(row_data->'options')>50 or length(row_data->>'reason')>100
  then raise exception 'Invalid comparison metadata' using errcode='22023'; end if;
  if row_data->>'candidate_id' is not null then select * into c from public.event_candidates where id=(row_data->>'candidate_id')::uuid and user_id=p_owner and run_id=b.run_id;
   if not found then raise exception 'Candidate unavailable in this revision' using errcode='42501'; end if;end if;
  if row_data->>'event_id' is not null then select ev.* into e from public.academic_events ev join public.calendar_event_links l on l.event_id=ev.id where ev.id=(row_data->>'event_id')::uuid and l.family_id=f.id;
   if not found then raise exception 'Event unavailable in this source family' using errcode='42501'; end if;end if;
  if c.id is null and (e.id is null or row_data->>'kind' not in ('removed','unchanged')) then raise exception 'Invalid absent-event comparison' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(row_data->'options') x where not exists(select 1 from public.academic_events ev where ev.id=(x->>'event_id')::uuid and ev.user_id=p_owner and ev.semester_id=b.semester_id and ev.revision=(x->>'revision')::int))
  then raise exception 'Invalid match option' using errcode='42501'; end if;
  insert into public.calendar_changes(user_id,semester_id,batch_id,source_id,run_id,candidate_id,event_id,before_event,ordinal,kind,changed_fields,flags,options,reason)
  values(p_owner,b.semester_id,b.id,b.source_id,b.run_id,c.id,e.id,case when e.id is not null then to_jsonb(e) end,n,row_data->>'kind',row_data->'changed_fields',row_data->'flags',row_data->'options',row_data->>'reason');
 end loop;
 update public.calendar_reimports set base_family_revision=f.revision,staged_signature=p_signature,revision=revision+1,last_operation_id=null,last_review_hash=null,last_result=null where id=b.id returning * into b;
 insert into public.calendar_import_actions(user_id,semester_id,batch_id,action,reviewed_by) values(p_owner,b.semester_id,b.id,'comparison_built',p_owner);
 return to_jsonb(b);
end $$;

create function public.m4b_reimport_detail(p_owner uuid,p_batch uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ctx jsonb; rows jsonb;
begin
 ctx:=public.m4b_reimport_context(p_owner,p_batch);
 select coalesce(jsonb_agg(to_jsonb(ch)||jsonb_build_object('proposed',c.proposed,'page_number',c.page_number,'line_number',c.line_number,'evidence_quote',c.evidence_quote) order by ordinal),'[]')
 into rows from public.calendar_changes ch left join public.event_candidates c on c.id=ch.candidate_id where ch.batch_id=p_batch and ch.user_id=p_owner;
 return jsonb_build_object('context',ctx,'changes',rows);
end $$;

create function public.m4b_validate_change_decision(d jsonb) returns void language plpgsql set search_path='' as $$
declare key text;
begin
 if d is null or jsonb_typeof(d)<>'object'
 or exists(select 1 from jsonb_object_keys(d) k where k not in ('action','resolution','target_event_id','expected_event_revision','draft','evidence_reviewed','exam_date_confirmed','removal_confirmed','distinct_confirmed','match_confirmed','shared_event_confirmed'))
 or not(d ?& array['action','resolution','target_event_id','expected_event_revision','draft','evidence_reviewed','exam_date_confirmed','removal_confirmed','distinct_confirmed','match_confirmed','shared_event_confirmed'])
 or not coalesce(d->>'action' in ('accept','reject','defer','merge'),false)
 or not coalesce(d->>'resolution' in ('add','update','remove','retain'),false)
 then raise exception 'Invalid or protected review field' using errcode='22023'; end if;
 foreach key in array array['evidence_reviewed','exam_date_confirmed','removal_confirmed','distinct_confirmed','match_confirmed','shared_event_confirmed'] loop
  if jsonb_typeof(d->key)<>'boolean' then raise exception 'Review confirmations must be explicit booleans' using errcode='22023';end if;
 end loop;
 if d->'draft'<>'null'::jsonb then perform public.m4b_validate_event_draft(d->'draft',false);end if;
end $$;

create function public.m4b_reimport_review(p_owner uuid,p_batch uuid,p_revision int,p_operation uuid,p_apply boolean,p_decisions jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.calendar_reimports; f public.calendar_source_families; ctx jsonb; ch public.calendar_changes; c public.event_candidates; e public.academic_events;
 item jsonb; d jsonb; event_data jsonb; action_name text; resolution_name text; hash text; result jsonb;
 added int:=0;changed int:=0;withdrawn int:=0;retained int:=0;merged int:=0;rejected int:=0;deferred int:=0;
begin
 select * into b from public.calendar_reimports where id=p_batch and user_id=p_owner;
 if not found then raise exception 'Unavailable comparison' using errcode='42501';end if;
 select * into f from public.calendar_source_families where id=b.family_id for update;
 perform 1 from public.academic_sources where id in (b.base_source_id,b.source_id) order by id for update;
 select * into b from public.calendar_reimports where id=p_batch for update;
 hash:=encode(sha256(convert_to(jsonb_build_object('apply',p_apply,'decisions',p_decisions)::text,'UTF8')),'hex');
 if p_operation is not null and b.last_operation_id=p_operation then
  if b.last_review_hash is distinct from hash then raise exception 'Operation reused with different decisions' using errcode='40001';end if;
  return b.last_result;
 end if;
 perform 1 from public.semesters where id=b.semester_id and user_id=p_owner for update;
 -- Lock current canonical rows before recomputing the comparison signature.
 perform 1 from public.academic_events where user_id=p_owner and semester_id=b.semester_id order by id for update;
 ctx:=public.m4b_reimport_context(p_owner,p_batch);
 if p_operation is null or p_apply is null or b.status<>'ready' or b.revision is distinct from p_revision or f.revision<>b.base_family_revision
 or b.staged_signature is null or b.staged_signature is distinct from ctx->>'signature'
 or ctx->'source'->>'status'<>'ready' or ctx->'previous_source'->>'status'<>'ready'
 then raise exception 'Comparison revision conflict; previous accepted events were preserved' using errcode='40001';end if;
 if p_decisions is null or jsonb_typeof(p_decisions)<>'array'
 or jsonb_array_length(p_decisions)<>(select count(*) from public.calendar_changes where batch_id=b.id)
 or exists(select 1 from jsonb_array_elements(p_decisions) x group by x->>'change_id' having count(*)>1)
 then raise exception 'Supply one explicit decision per comparison row' using errcode='22023';end if;
 -- First pass validates every row and every confirmation before changing canonical data.
 for item in select value from jsonb_array_elements(p_decisions) loop
  if exists(select 1 from jsonb_object_keys(item) k where k not in ('change_id','expected_revision','decision')) then raise exception 'Protected decision envelope' using errcode='22023';end if;
  select * into ch from public.calendar_changes where id=(item->>'change_id')::uuid and batch_id=b.id and user_id=p_owner for update;
  if not found or ch.revision is distinct from (item->>'expected_revision')::int then raise exception 'Change row revision conflict' using errcode='40001';end if;
  d:=item->'decision';perform public.m4b_validate_change_decision(d);
  action_name:=d->>'action';resolution_name:=d->>'resolution';event_data:=d->'draft';e:=null;c:=null;
  if d->>'target_event_id' is not null then
   select * into e from public.academic_events where id=(d->>'target_event_id')::uuid and user_id=p_owner and semester_id=b.semester_id;
   if not found or e.revision is distinct from (d->>'expected_event_revision')::int then raise exception 'Matched event revision conflict' using errcode='40001';end if;
  elsif d->>'expected_event_revision' is not null then raise exception 'Invalid event revision without target' using errcode='22023';end if;
  if p_apply then
   if action_name='defer' then raise exception 'Resolve deferred rows before applying the calendar revision' using errcode='22023';end if;
   if action_name in ('accept','merge') then
    if ch.candidate_id is not null then select * into c from public.event_candidates where id=ch.candidate_id and run_id=b.run_id and user_id=p_owner;
     if not found or c.status not in ('pending','deferred','rejected') or c.proposed is null then raise exception 'Candidate was already decided or erased' using errcode='40001';end if;end if;
    if d->'evidence_reviewed' is distinct from 'true'::jsonb then raise exception 'Inspect revised source evidence before applying' using errcode='22023';end if;
    if action_name='merge' then
     perform public.m4b_validate_event_draft(event_data,true);
     if c.id is null or e.id is null or e.calendar_status<>'active' or e.category<>event_data->>'category' or e.starts_on<>(event_data->>'starts_on')::date or e.ends_on_exclusive<>(event_data->>'ends_on_exclusive')::date
     then raise exception 'Merge adds evidence only to an active event with matching category and dates' using errcode='22023';end if;
    elsif resolution_name='add' then
     perform public.m4b_validate_event_draft(event_data,true);
     if c.id is null or e.id is not null or ch.event_id is not null then raise exception 'Add requires an unmatched new candidate' using errcode='22023';end if;
     if exists(select 1 from public.academic_events ev where ev.user_id=p_owner and ev.semester_id=b.semester_id and ev.calendar_status='active'
      and ((ev.category=event_data->>'category' and ev.starts_on=(event_data->>'starts_on')::date and ev.ends_on_exclusive=(event_data->>'ends_on_exclusive')::date)
      or lower(regexp_replace(btrim(ev.title),'\s+',' ','g'))=lower(regexp_replace(btrim(event_data->>'title'),'\s+',' ','g'))))
      and d->'distinct_confirmed' is distinct from 'true'::jsonb then raise exception 'Possible duplicate; merge or explicitly confirm a distinct event' using errcode='23505';end if;
    else
     if e.id is null or not exists(select 1 from public.calendar_event_links where family_id=f.id and event_id=e.id) then raise exception 'Match must belong to this source family' using errcode='42501';end if;
     if resolution_name='update' then
      if (exists(select 1 from public.calendar_event_links other_link where other_link.event_id=e.id and other_link.family_id<>f.id)
 or exists(select 1 from public.event_evidence other_evidence where other_evidence.event_id=e.id and not other_evidence.source_deleted
 and not exists(select 1 from public.calendar_source_versions other_version where other_version.source_id=other_evidence.source_id and other_version.family_id=f.id))) and d->'shared_event_confirmed' is distinct from 'true'::jsonb then raise exception 'Confirm changes to a shared canonical event' using errcode='22023';end if;
      perform public.m4b_validate_event_draft(event_data,true);
      if c.id is null then raise exception 'An update needs revised source evidence' using errcode='22023';end if;
     elsif resolution_name='remove' then
      if ch.kind<>'removed' or ch.event_id is distinct from e.id or d->'removal_confirmed' is distinct from 'true'::jsonb
      then raise exception 'Confirm the proposed removal explicitly; absence is not proof of cancellation' using errcode='22023';end if;
      if (exists(select 1 from public.calendar_event_links where event_id=e.id and family_id<>f.id)
       or exists(select 1 from public.event_evidence x where x.event_id=e.id and not x.source_deleted and not exists(select 1 from public.calendar_source_versions v where v.source_id=x.source_id and v.family_id=f.id)))
       and d->'shared_event_confirmed' is distinct from 'true'::jsonb then raise exception 'Confirm withdrawal of an event supported outside this source family' using errcode='22023';end if;
     elsif resolution_name<>'retain' then raise exception 'Invalid resolution' using errcode='22023';end if;
    end if;
    if e.id is not null and (ch.event_id is distinct from e.id or ch.kind in ('ambiguous','duplicate')) and d->'match_confirmed' is distinct from 'true'::jsonb
    then raise exception 'Explicitly confirm an uncertain or manually selected match' using errcode='22023';end if;
    if ((action_name='merge' or resolution_name in ('add','update')) and event_data->>'category' in ('exam','exam_period')
     or action_name='accept' and resolution_name in ('update','remove') and e.category in ('exam','exam_period'))
     and d->'exam_date_confirmed' is distinct from 'true'::jsonb
    then raise exception 'Explicit exam-date change or removal confirmation required' using errcode='22023';end if;
   end if;
  end if;
 end loop;
 if p_apply and exists(select 1 from jsonb_array_elements(p_decisions) choice_row
  join public.calendar_changes change_row on change_row.id=(choice_row->>'change_id')::uuid
  where choice_row->'decision'->>'action' in ('accept','merge')
  group by choice_row->'decision'->>'target_event_id'
  having count(*) filter(where choice_row->'decision'->>'action'='accept' and choice_row->'decision'->>'resolution' in ('update','remove'))>0
  and count(*) filter(where change_row.candidate_id is not null or choice_row->'decision'->>'resolution'='remove')>1)
 then raise exception 'Conflicting update, withdrawal or evidence decisions target one event; resolve the ambiguity' using errcode='23505';end if;
 perform set_config('bunkbuddy.reimport_batch',b.id::text,true);
 for item in select value from jsonb_array_elements(p_decisions) loop
  select * into ch from public.calendar_changes where id=(item->>'change_id')::uuid;
  d:=item->'decision';action_name:=d->>'action';resolution_name:=d->>'resolution';event_data:=d->'draft';e:=null;c:=null;
  if d->>'target_event_id' is not null then select * into e from public.academic_events where id=(d->>'target_event_id')::uuid;end if;
  if ch.candidate_id is not null then select * into c from public.event_candidates where id=ch.candidate_id;end if;
  if p_apply then
   if action_name='accept' or action_name='merge' then
    if action_name='merge' then
     update public.academic_events set revision=revision+1,updated_at=now(),user_corrected=user_corrected or public.m4b_event_draft_json(to_jsonb(e)) is distinct from c.proposed where id=e.id returning * into e;merged:=merged+1;
    elsif resolution_name='add' then
     insert into public.academic_events(user_id,semester_id,title,category,starts_on,ends_on_exclusive,description,start_time,end_time,venue,subject_label,exam_type,reviewed_by,exam_date_confirmed_by,exam_date_confirmed_at,user_corrected)
     values(p_owner,b.semester_id,btrim(event_data->>'title'),event_data->>'category',(event_data->>'starts_on')::date,(event_data->>'ends_on_exclusive')::date,event_data->>'description',
      (event_data->>'start_time')::time,(event_data->>'end_time')::time,event_data->>'venue',event_data->>'subject_label',event_data->>'exam_type',p_owner,
      case when event_data->>'category' in ('exam','exam_period') then p_owner end,case when event_data->>'category' in ('exam','exam_period') then now() end,event_data is distinct from c.proposed) returning * into e;added:=added+1;
    elsif resolution_name='update' then
     update public.academic_events set title=btrim(event_data->>'title'),category=event_data->>'category',starts_on=(event_data->>'starts_on')::date,ends_on_exclusive=(event_data->>'ends_on_exclusive')::date,
      description=event_data->>'description',start_time=(event_data->>'start_time')::time,end_time=(event_data->>'end_time')::time,venue=event_data->>'venue',subject_label=event_data->>'subject_label',exam_type=event_data->>'exam_type',
      calendar_status='active',revision=revision+1,updated_at=now(),reviewed_by=p_owner,reviewed_at=now(),user_corrected=user_corrected or event_data is distinct from c.proposed,
      exam_date_confirmed_by=case when event_data->>'category' in ('exam','exam_period') then p_owner end,exam_date_confirmed_at=case when event_data->>'category' in ('exam','exam_period') then now() end
     where id=e.id returning * into e;changed:=changed+1;
    elsif resolution_name='remove' then
     update public.academic_events set calendar_status='withdrawn',revision=revision+1,updated_at=now(),reviewed_by=p_owner,reviewed_at=now() where id=e.id returning * into e;withdrawn:=withdrawn+1;
    else
     if c.id is not null then update public.academic_events set revision=revision+1,updated_at=now(),user_corrected=user_corrected or public.m4b_event_draft_json(to_jsonb(e)) is distinct from c.proposed where id=e.id returning * into e;end if;retained:=retained+1;
    end if;
    if c.id is not null then
     insert into public.event_evidence(user_id,semester_id,event_id,source_id,run_id,candidate_id,page_number,line_number,quote,confidence,method)
     values(p_owner,b.semester_id,e.id,b.source_id,b.run_id,c.id,c.page_number,c.line_number,c.evidence_quote,c.confidence,c.method);
     update public.event_candidates set draft=case when resolution_name='retain' then public.m4b_event_draft_json(to_jsonb(e)) else event_data end,status=case when action_name='merge' then 'merged' else 'accepted' end,
      revision=revision+1,accepted_event_id=e.id,reviewed_by=p_owner,reviewed_at=now() where id=c.id;
    end if;
    if c.id is not null or not exists(select 1 from jsonb_array_elements(p_decisions) other join public.calendar_changes other_change on other_change.id=(other->>'change_id')::uuid
      where other_change.candidate_id is not null and other->'decision'->>'action' in ('accept','merge') and other->'decision'->>'target_event_id'=e.id::text)
    then insert into public.calendar_event_links(user_id,semester_id,family_id,event_id,observed_source_id,observed_run_id,observed_candidate_id)
     values(p_owner,b.semester_id,f.id,e.id,b.source_id,b.run_id,c.id)
     on conflict(family_id,event_id) do update set observed_source_id=excluded.observed_source_id,observed_run_id=excluded.observed_run_id,observed_candidate_id=excluded.observed_candidate_id;end if;
    insert into public.academic_review_actions(user_id,semester_id,source_id,candidate_id,event_id,event_ref,event_revision,operation_id,action,reviewed_by)
     values(p_owner,b.semester_id,b.source_id,c.id,e.id,e.id,e.revision,p_operation,case when action_name='merge' then 'merge' else 'accept' end,p_owner);
   elsif action_name='reject' then
    rejected:=rejected+1;
    if c.id is not null then
     update public.event_candidates set draft=coalesce(nullif(event_data,'null'::jsonb),proposed),status='rejected',revision=revision+1,reviewed_by=p_owner,reviewed_at=now() where id=c.id;
    end if;
    -- Remember the declined source proposal separately from accepted canonical values.
    if ch.event_id is not null and not exists(select 1 from jsonb_array_elements(p_decisions) other
     where other->>'change_id'<>ch.id::text and other->'decision'->>'action' in ('accept','merge') and other->'decision'->>'target_event_id'=ch.event_id::text)
    then update public.calendar_event_links set observed_source_id=b.source_id,observed_run_id=b.run_id,observed_candidate_id=c.id where family_id=f.id and event_id=ch.event_id;end if;
   end if;
  elsif action_name='defer' then deferred:=deferred+1;
  end if;
  update public.calendar_changes set decision=d,reviewed_by=p_owner,reviewed_at=now(),revision=revision+1 where id=ch.id;
  insert into public.calendar_import_actions(user_id,semester_id,batch_id,change_ref,operation_id,action,resolution,event_ref,event_revision,exam_date_confirmed,removal_confirmed,identity_confirmed,applied,reviewed_by)
   values(p_owner,b.semester_id,b.id,ch.id,p_operation,case when p_apply then action_name else 'draft_'||action_name end,resolution_name,coalesce(e.id,(d->>'target_event_id')::uuid,ch.event_id),e.revision,(d->>'exam_date_confirmed')::boolean,(d->>'removal_confirmed')::boolean,(d->>'match_confirmed')::boolean,p_apply,p_owner);
 end loop;
 if p_apply then
  update public.calendar_source_families set current_source_id=b.source_id,revision=revision+1 where id=f.id;
  -- Invalidate P4 receipts for the revised run now that its candidates were decided transactionally.
  update public.extraction_runs set revision=revision+1,last_operation_id=null,last_review_hash=null,last_review_result=null where id=b.run_id;
 end if;
 perform set_config('bunkbuddy.reimport_batch','',true);
 result:=jsonb_build_object('applied',p_apply,'added',added,'changed',changed,'withdrawn',withdrawn,'retained',retained,'merged',merged,'rejected',rejected,'deferred',deferred,'revision',b.revision+1);
 update public.calendar_reimports set revision=revision+1,status=case when p_apply then 'applied' else status end,applied_at=case when p_apply then now() else applied_at end,
 summary=case when p_apply then result-'applied' else summary end,last_operation_id=p_operation,last_review_hash=hash,last_result=result where id=b.id;
 return result;
end $$;

-- A fixed field projection prevents protected event metadata entering candidate drafts.
create function public.m4b_event_draft_json(e jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('title',e->'title','category',e->'category','starts_on',e->'starts_on','ends_on_exclusive',e->'ends_on_exclusive','description',e->'description',
 'start_time',case when e->>'start_time' is not null then to_jsonb(left(e->>'start_time',5)) else 'null'::jsonb end,
 'end_time',case when e->>'end_time' is not null then to_jsonb(left(e->>'end_time',5)) else 'null'::jsonb end,'venue',e->'venue','subject_label',e->'subject_label','exam_type',e->'exam_type')
$$;

do $$ declare sig text; begin
 foreach sig in array array[
 'm4b_event_history_trigger()','m4b_reimport_source_trigger()','m4b_validate_change_decision(jsonb)','m4b_event_draft_json(jsonb)',
 'm4b_reimport_begin(uuid,uuid,uuid,int,int,text,text,bigint,text)','m4b_reimport_refresh(uuid,uuid)',
 'm4b_reimport_prepare_run(uuid,uuid,int,uuid,boolean,text,text)','m4b_reimport_context(uuid,uuid)',
 'm4b_reimport_stage(uuid,uuid,int,text,jsonb,boolean)','m4b_reimport_detail(uuid,uuid)','m4b_reimport_review(uuid,uuid,int,uuid,boolean,jsonb)'] loop
  execute 'revoke all on function public.'||sig||' from public,anon,authenticated,service_role';
  if sig not in ('m4b_event_history_trigger()','m4b_reimport_source_trigger()','m4b_validate_change_decision(jsonb)','m4b_event_draft_json(jsonb)') then
   execute 'grant execute on function public.'||sig||' to service_role';
  end if;
 end loop;
end $$;

create function public.m4b_reimport_catalog(p_owner uuid,p_semester uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.semesters where id=p_semester and user_id=p_owner) then raise exception 'Unavailable semester' using errcode='42501';end if;
 return jsonb_build_object(
 'families',(select coalesce(jsonb_agg(to_jsonb(f) order by created_at,id),'[]') from public.calendar_source_families f where user_id=p_owner and semester_id=p_semester),
 'versions',(select coalesce(jsonb_agg(to_jsonb(v) order by version_number,source_id),'[]') from public.calendar_source_versions v where user_id=p_owner and semester_id=p_semester),
 'batches',(select coalesce(jsonb_agg(to_jsonb(b) order by created_at desc,id),'[]') from public.calendar_reimports b where user_id=p_owner and semester_id=p_semester));
end $$;
revoke all on function public.m4b_reimport_catalog(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.m4b_reimport_catalog(uuid,uuid) to service_role;

commit;
