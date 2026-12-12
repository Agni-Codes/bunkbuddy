-- Empty/disposable development only. Back up first. Never delete source objects as a UI rollback.
begin;
do $$ begin
 if exists(select 1 from public.extraction_runs) or exists(select 1 from public.academic_events)
 then raise exception 'Back up/reconcile D3 data before rollback; prefer a forward correction'; end if;
end $$;
create or replace function public.m4b_source_delete(p_owner uuid,p_id uuid,p_revision int,p_phase text) returns jsonb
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


drop function public.m4b_retire_source(uuid,uuid,int,text,text,jsonb,boolean);
drop function public.m4b_source_deletion_plan(uuid,uuid);
drop function public.m4b_review_candidates(uuid,uuid,int,uuid,jsonb);
drop function public.m4b_extraction_finish(uuid,uuid,uuid,jsonb,jsonb,jsonb);
drop function public.m4b_extraction_begin(uuid,uuid,int,uuid,text,text);
drop function public.m4b_extraction_expire(uuid);
drop function public.m4b_validate_event_draft(jsonb,boolean);
drop table public.academic_review_actions;
drop table public.event_evidence;
drop table public.event_candidates;
drop table public.academic_events;
drop table public.extraction_runs;
commit;