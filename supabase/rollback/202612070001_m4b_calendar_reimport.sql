-- Disposable development databases only. Prefer a forward correction after real use.
begin;
do $$ begin
 if exists(select 1 from public.calendar_source_families)
 or exists(select 1 from public.calendar_reimports)
 or exists(select 1 from public.academic_event_history where action<>'baseline')
 or exists(select 1 from public.academic_events where calendar_status<>'active')
 then raise exception 'D4 data exists; preserve accepted history and use a forward recovery' using errcode='55000';end if;
end $$;
drop trigger m4b_reimport_source on public.academic_sources;
drop trigger m4b_event_history on public.academic_events;
drop trigger m4b_event_erase on public.academic_events;
drop function public.m4b_reimport_review(uuid,uuid,int,uuid,boolean,jsonb);
drop function public.m4b_reimport_detail(uuid,uuid);
drop function public.m4b_reimport_stage(uuid,uuid,int,text,jsonb,boolean);
drop function public.m4b_reimport_context(uuid,uuid);
drop function public.m4b_reimport_prepare_run(uuid,uuid,int,uuid,boolean,text,text);
drop function public.m4b_reimport_refresh(uuid,uuid);
drop function public.m4b_reimport_begin(uuid,uuid,uuid,int,int,text,text,bigint,text);
drop function public.m4b_reimport_catalog(uuid,uuid);
drop function public.m4b_validate_change_decision(jsonb);
drop function public.m4b_event_draft_json(jsonb);
drop function public.m4b_event_history_trigger();
drop function public.m4b_reimport_source_trigger();
drop function public.m4b_review_candidates(uuid,uuid,int,uuid,jsonb);
alter function public.m4b_p4_review_candidates(uuid,uuid,int,uuid,jsonb) rename to m4b_review_candidates;
grant execute on function public.m4b_review_candidates(uuid,uuid,int,uuid,jsonb) to service_role;
drop table public.calendar_import_actions;
drop table public.academic_event_history;
drop table public.calendar_changes;
drop table public.calendar_reimports;
drop table public.calendar_event_links;
drop table public.calendar_source_versions;
drop table public.calendar_source_families;
drop index public.academic_events_identity;
alter table public.academic_events drop column calendar_status;
create unique index academic_events_identity on public.academic_events
 (user_id,semester_id,lower(regexp_replace(btrim(title),'\s+',' ','g')),category,starts_on,ends_on_exclusive,start_time,end_time,lower(btrim(subject_label))) nulls not distinct;
commit;
