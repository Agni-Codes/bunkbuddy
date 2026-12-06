-- D2 / M4b P3. Additive only; install M2 and D1 first. Never run from the web build.
begin;
create table public.academic_sources (
 id uuid primary key, user_id uuid not null references auth.users on delete cascade,
 semester_id uuid not null, source_kind text not null check(source_kind in ('document','timetable_csv')),
 object_key text not null unique, original_filename text,
 mime_type text check(mime_type in ('application/pdf','image/png','image/jpeg','text/csv')),
 size_bytes bigint check(size_bytes between 1 and 15000000),
 sha256 text check(sha256 ~ '^[a-f0-9]{64}$'),
 status text not null check(status in ('uploading','ready','failed','deleting','cleanup_failed','deleted')),
 verification_status text not null default 'unverified' check(verification_status='unverified'),
 revision int not null default 1 check(revision>0), upload_lease_until timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
 unique(user_id,semester_id,id),
 foreign key(user_id,semester_id) references public.semesters(user_id,id),
 check(status='deleted' or (original_filename is not null and mime_type is not null and size_bytes is not null and sha256 is not null)),
 check(object_key like user_id::text || '/' || id::text || '/original.%')
);
create index academic_sources_owner on public.academic_sources(user_id,semester_id);
create table public.timetable_import_batches (
 id uuid primary key, user_id uuid not null references auth.users on delete cascade,
 semester_id uuid not null, section_id uuid not null, version_id uuid not null, source_id uuid not null,
 version_revision int not null check(version_revision>0), revision int not null default 1 check(revision>0),
 status text not null default 'staged' check(status in ('staged','committed','discarded')),
 commit_choices jsonb, summary jsonb, created_at timestamptz not null default now(), committed_at timestamptz,
 unique(user_id,id), unique(user_id,semester_id,section_id,version_id,id), unique(user_id,source_id,version_id),
 foreign key(user_id,semester_id,source_id) references public.academic_sources(user_id,semester_id,id),
 foreign key(user_id,semester_id,section_id,version_id) references public.timetable_versions(user_id,semester_id,section_id,id)
);
create table public.timetable_import_rows (
 user_id uuid not null references auth.users on delete cascade, batch_id uuid not null,
 semester_id uuid not null, section_id uuid not null, version_id uuid not null,
 row_number int not null check(row_number>0), entry_data jsonb not null check(jsonb_typeof(entry_data)='object'),
 errors jsonb not null check(jsonb_typeof(errors)='array'), new_entry_id uuid not null default gen_random_uuid(),
 match_id uuid, match_revision int, matched_snapshot jsonb,
 primary key(batch_id,row_number),
 foreign key(user_id,semester_id,section_id,version_id,batch_id) references public.timetable_import_batches(user_id,semester_id,section_id,version_id,id) on delete cascade,
 foreign key(user_id,semester_id,section_id,version_id,match_id) references public.timetable_entries(user_id,semester_id,section_id,version_id,id)
);
do $$ declare t text; begin
 foreach t in array array['academic_sources','timetable_import_batches','timetable_import_rows'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('create policy read_own on public.%I for select to authenticated using(user_id=auth.uid())',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to authenticated,service_role',t);
 end loop;
end $$;

-- Dedicated private bucket. No browser writes: validation must precede every Storage upload.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('academic-sources','academic-sources',false,15000000,array['application/pdf','image/png','image/jpeg','text/csv']);
create function public.m4b_can_read_source(p_key text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.academic_sources where object_key=p_key and user_id=auth.uid() and status='ready')
$$;
revoke all on function public.m4b_can_read_source(text) from public,anon,authenticated,service_role;
grant execute on function public.m4b_can_read_source(text) to anon,authenticated;
create policy m4b_sources_read on storage.objects for select to authenticated using (
 bucket_id='academic-sources' and public.m4b_can_read_source(name));
-- Restrictive guards prevent an existing broad policy from enabling direct client writes.
create policy m4b_sources_no_insert on storage.objects as restrictive for insert to anon,authenticated
 with check(bucket_id<>'academic-sources');
create policy m4b_sources_no_update on storage.objects as restrictive for update to anon,authenticated
 using(bucket_id<>'academic-sources') with check(bucket_id<>'academic-sources');
create policy m4b_sources_no_delete on storage.objects as restrictive for delete to anon,authenticated
 using(bucket_id<>'academic-sources');
create policy m4b_sources_private on storage.objects as restrictive for select to anon,authenticated using (
 bucket_id<>'academic-sources' or (
 auth.uid() is not null and public.m4b_can_read_source(name)));

create function public.m4b_source_begin(p_owner uuid,p_id uuid,p_semester uuid,p_kind text,p_filename text,p_mime text,p_size bigint,p_sha text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.academic_sources; ext text;
begin
 if p_owner is null or not exists(select 1 from public.semesters where user_id=p_owner and id=p_semester)
 then raise exception 'Unavailable semester' using errcode='42501'; end if;
 if p_filename is null or length(p_filename) not between 1 and 200 or p_filename ~ '[/\\[:cntrl:]]'
 then raise exception 'Invalid filename' using errcode='22023'; end if;
 if (p_kind='document' and p_mime not in ('application/pdf','image/png','image/jpeg'))
 or (p_kind='timetable_csv' and p_mime<>'text/csv') then raise exception 'Invalid source type' using errcode='22023'; end if;
 ext:=case p_mime when 'application/pdf' then 'pdf' when 'image/png' then 'png' when 'image/jpeg' then 'jpg' when 'text/csv' then 'csv' end;
 select * into s from public.academic_sources where id=p_id;
 if found then
  if s.user_id<>p_owner or s.semester_id<>p_semester or s.sha256 is distinct from p_sha or s.source_kind<>p_kind
  then raise exception 'Source identity conflict' using errcode='40001'; end if;
  return to_jsonb(s)||jsonb_build_object('created',false);
 end if;
 insert into public.academic_sources(id,user_id,semester_id,source_kind,object_key,original_filename,mime_type,size_bytes,sha256,status,upload_lease_until)
 values(p_id,p_owner,p_semester,p_kind,p_owner::text||'/'||p_id::text||'/original.'||ext,p_filename,p_mime,p_size,p_sha,'uploading',now()+interval '2 minutes') returning * into s;
 return to_jsonb(s)||jsonb_build_object('created',true);
end $$;

create function public.m4b_source_uploaded(p_owner uuid,p_id uuid,p_success boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.academic_sources;
begin
 select * into s from public.academic_sources where id=p_id and user_id=p_owner for update;
 if not found then raise exception 'Unavailable source' using errcode='42501'; end if;
 if s.status='uploading' then
  update public.academic_sources set status=case when p_success then 'ready' else 'failed' end,
  upload_lease_until=null,revision=revision+1,updated_at=now() where id=p_id returning * into s;
 else
  update public.academic_sources set upload_lease_until=null where id=p_id returning * into s;
 end if;
 return to_jsonb(s);
end $$;

create function public.m4b_source_delete(p_owner uuid,p_id uuid,p_revision int,p_phase text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.academic_sources;
begin
 -- P3 has no accepted calendar events. A future event schema must install an event-aware
 -- keep/delete confirmation workflow BEFORE deletion is permitted. Fail closed on expansion.
 if to_regclass('public.academic_events') is not null then
  raise exception 'Event-aware source deletion must be installed; accepted events were not deleted' using errcode='55000';
 end if;
 select * into s from public.academic_sources where id=p_id and user_id=p_owner for update;
 if not found then raise exception 'Unavailable source' using errcode='42501'; end if;
 if s.status='deleted' and p_phase in ('request','complete') then return to_jsonb(s); end if;
 if p_revision is null or s.revision<>p_revision then raise exception 'Revision conflict; reload sources' using errcode='40001'; end if;
 if p_phase='request' then
  if s.status='deleted' then return to_jsonb(s); end if;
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

create function public.m4b_import_stage(p_owner uuid,p_id uuid,p_source uuid,p_version uuid,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.academic_sources; v public.timetable_versions; b public.timetable_import_batches;
 r jsonb; d jsonb; errs jsonb; e public.timetable_entries; n int; index_no int:=0;
begin
 select * into s from public.academic_sources where id=p_source and user_id=p_owner for update;
 if not found or s.status<>'ready' or s.source_kind<>'timetable_csv' then raise exception 'Unavailable CSV source' using errcode='42501'; end if;
 select * into v from public.timetable_versions where id=p_version and user_id=p_owner and deleted_at is null for share;
 if not found or v.semester_id<>s.semester_id or v.status='archived'
 or not exists(select 1 from public.academic_sections where id=v.section_id and user_id=p_owner and deleted_at is null)
 then raise exception 'Unavailable timetable scope' using errcode='42501'; end if;
 select * into b from public.timetable_import_batches where user_id=p_owner and source_id=p_source and version_id=p_version;
 if found then return to_jsonb(b); end if;
 if p_rows is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 1000 then raise exception 'CSV must contain 1 to 1000 rows' using errcode='22023'; end if;
 insert into public.timetable_import_batches(id,user_id,semester_id,section_id,version_id,source_id,version_revision)
 values(p_id,p_owner,v.semester_id,v.section_id,v.id,p_source,v.revision) returning * into b;
 for r in select value from jsonb_array_elements(p_rows) loop
  index_no:=index_no+1; d:=r->'data'; errs:=r->'errors'; e:=null;
  if jsonb_typeof(d)<>'object' or jsonb_typeof(errs)<>'array' then raise exception 'Invalid staging data' using errcode='22023'; end if;
  if jsonb_array_length(errs)=0 then
   if nullif(r->>'entry_id','') is not null then
    select * into e from public.timetable_entries where id=(r->>'entry_id')::uuid and user_id=p_owner and version_id=v.id and deleted_at is null;
    if not found then errs:=errs||'["Entry ID unavailable in selected timetable"]'::jsonb; end if;
   else
    select count(*) into n from public.timetable_entries where user_id=p_owner and version_id=v.id and deleted_at is null
     and lower(btrim(subject_label))=lower(btrim(d->>'subject_label')) and weekday=(d->>'weekday')::int
     and starts_at=(d->>'starts_at')::time and ends_at=(d->>'ends_at')::time;
    if n>1 then errs:=errs||'["Multiple matching classes; provide a stable entry_id"]'::jsonb;
    elsif n=1 then
     select * into e from public.timetable_entries where user_id=p_owner and version_id=v.id and deleted_at is null
      and lower(btrim(subject_label))=lower(btrim(d->>'subject_label')) and weekday=(d->>'weekday')::int
      and starts_at=(d->>'starts_at')::time and ends_at=(d->>'ends_at')::time;
    end if;
   end if;
   if e.id is not null and nullif(r->>'revision','') is not null and (r->>'revision')::int<>e.revision
   then errs:=errs||'["CSV revision is stale; export a fresh copy"]'::jsonb; end if;
  end if;
  insert into public.timetable_import_rows(user_id,semester_id,section_id,version_id,batch_id,row_number,entry_data,errors,match_id,match_revision,matched_snapshot)
   values(p_owner,v.semester_id,v.section_id,v.id,b.id,index_no,d,errs,e.id,e.revision,case when e.id is null then null else to_jsonb(e) end);
 end loop;
 return to_jsonb(b);
end $$;

create function public.m4b_import_commit(p_owner uuid,p_batch uuid,p_revision int,p_choices jsonb,p_acknowledge boolean default false,p_reviewed_warnings jsonb default '[]')
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.timetable_import_batches; s public.academic_sources; v public.timetable_versions;
 r public.timetable_import_rows; choice jsonb; data jsonb; result jsonb; details text;
 added int:=0; changed int:=0; skipped int:=0; target uuid; actions jsonb; all_warnings jsonb:='[]';
begin
 select * into b from public.timetable_import_batches where id=p_batch and user_id=p_owner;
 if not found then raise exception 'Unavailable import' using errcode='42501'; end if;
 select * into s from public.academic_sources where id=b.source_id and user_id=p_owner for update;
 select * into b from public.timetable_import_batches where id=p_batch and user_id=p_owner for update;
 actions:=jsonb_build_object('choices',p_choices,'acknowledge',coalesce(p_acknowledge,false),'reviewed_warnings',p_reviewed_warnings);
 if b.status='committed' then
  if b.commit_choices is distinct from actions then raise exception 'Import already committed with other choices' using errcode='40001'; end if;
  return jsonb_build_object('applied',true,'summary',b.summary,'warnings','[]'::jsonb);
 end if;
 if b.status<>'staged' or s.status<>'ready' then raise exception 'Import source is no longer available' using errcode='55000'; end if;
 if p_revision is null or b.revision<>p_revision then raise exception 'Import revision conflict' using errcode='40001'; end if;
 if p_choices is null or jsonb_typeof(p_choices)<>'array' or jsonb_array_length(p_choices)<>(select count(*) from public.timetable_import_rows where batch_id=p_batch)
 or exists(select 1 from jsonb_array_elements(p_choices) c group by c->>'row_number' having count(*)>1)
 then raise exception 'Choose Add, Update or Skip exactly once for every row' using errcode='22023'; end if;
 -- Match P1's entry-before-parent lock order. Freeze existing identities before duplicate checks.
 perform 1 from public.timetable_entries where user_id=p_owner and version_id=b.version_id order by id for update;
 select * into v from public.timetable_versions where id=b.version_id and user_id=p_owner and deleted_at is null for update;
 if not found or v.revision<>b.version_revision or v.status='archived' then raise exception 'Timetable changed; preview a fresh import' using errcode='40001'; end if;
 perform set_config('request.jwt.claim.sub',p_owner::text,true);
 begin
  for r in select * from public.timetable_import_rows where batch_id=p_batch order by row_number loop
   select value into choice from jsonb_array_elements(p_choices) where (value->>'row_number')::int=r.row_number;
   if choice is null or not coalesce(choice->>'action' in ('add','update','skip'),false) then raise exception 'Invalid row choice' using errcode='22023'; end if;
   if choice->>'action'='skip' then skipped:=skipped+1; continue; end if;
   if jsonb_array_length(r.errors)>0 then raise exception 'Invalid rows must be skipped' using errcode='22023'; end if;
   data:=r.entry_data;
   if exists(select 1 from jsonb_object_keys(data) k where k not in ('subject_label','subject_code','faculty','room','weekday','starts_at','ends_at','attendance_units'))
   then raise exception 'Protected import field' using errcode='22023'; end if;
   if choice->>'action'='update' then
    if r.match_id is null or (choice->>'target_id')::uuid is distinct from r.match_id
    or (choice->>'expected_revision')::int is distinct from r.match_revision then raise exception 'Explicit preview match and revision required' using errcode='22023'; end if;
    target:=r.match_id;
   else
    if r.match_id is not null then raise exception 'Matching class exists; choose Update or Skip' using errcode='23505'; end if;
    target:=r.new_entry_id;
   end if;
   if exists(select 1 from public.timetable_entries where user_id=p_owner and version_id=b.version_id and deleted_at is null and id<>target
    and lower(btrim(subject_label))=lower(btrim(data->>'subject_label')) and weekday=(data->>'weekday')::int
    and starts_at=(data->>'starts_at')::time and ends_at=(data->>'ends_at')::time)
   then raise exception 'Duplicate class; refresh preview and choose Update or Skip' using errcode='23505'; end if;
   if choice->>'action'='add' then data:=data||jsonb_build_object('semester_id',b.semester_id,'section_id',b.section_id,'version_id',b.version_id); end if;
   result:=public.m4b_save_timetable('timetable_entries',target,case when choice->>'action'='add' then 0 else r.match_revision end,data,true);
   if not (result->>'applied')::boolean then
    raise exception using errcode='PZ002',message='Import conflict review required',
     detail=(all_warnings||jsonb_build_array(jsonb_build_object('row_number',r.row_number,'warnings',result->'warnings')))::text;
   end if;
   if jsonb_array_length(result->'warnings')>0 then
    all_warnings:=all_warnings||jsonb_build_array(jsonb_build_object('row_number',r.row_number,'warnings',
      (select jsonb_agg(w order by w->>'code',w->>'record_id') from jsonb_array_elements(result->'warnings') w)));
   end if;
   if choice->>'action'='add' then added:=added+1; else changed:=changed+1; end if;
  end loop;
  if jsonb_array_length(all_warnings)>0 and (not coalesce(p_acknowledge,false) or all_warnings is distinct from p_reviewed_warnings) then
   raise exception using errcode='PZ002',message='Review all import conflicts',detail=all_warnings::text;
  end if;
  result:=jsonb_build_object('added',added,'updated',changed,'skipped',skipped);
  update public.timetable_import_batches set status='committed',revision=revision+1,commit_choices=actions,summary=result,committed_at=now() where id=p_batch;
 exception when sqlstate 'PZ002' then
  get stacked diagnostics details=PG_EXCEPTION_DETAIL;
  return jsonb_build_object('applied',false,'summary',null,'warnings',details::jsonb);
 end;
 return jsonb_build_object('applied',true,'summary',result,'warnings','[]'::jsonb);
end $$;

-- New mutations are callable only by the academic API's verified server identity.
do $$ declare sig text; begin
 foreach sig in array array[
  'm4b_source_begin(uuid,uuid,uuid,text,text,text,bigint,text)',
  'm4b_source_uploaded(uuid,uuid,boolean)','m4b_source_delete(uuid,uuid,int,text)',
  'm4b_import_stage(uuid,uuid,uuid,uuid,jsonb)','m4b_import_commit(uuid,uuid,int,jsonb,boolean,jsonb)'] loop
  execute 'revoke all on function public.'||sig||' from public,anon,authenticated,service_role';
  execute 'grant execute on function public.'||sig||' to service_role';
 end loop;
end $$;
commit;
