-- Disposable development only. Back up first; remove physical files through Storage API first.
-- Never SQL-delete storage.objects: doing so would orphan the underlying files.
begin;
do $$ begin
 if exists(select 1 from public.academic_sources) or exists(select 1 from public.timetable_import_batches)
 or exists(select 1 from storage.objects where bucket_id='academic-sources')
 then raise exception 'Back up D2 data and purge originals through the Storage API before schema rollback'; end if;
end $$;
drop policy m4b_sources_read on storage.objects;
drop policy m4b_sources_private on storage.objects;
drop policy m4b_sources_no_insert on storage.objects;
drop policy m4b_sources_no_update on storage.objects;
drop policy m4b_sources_no_delete on storage.objects;
drop function public.m4b_can_read_source(text);
drop function public.m4b_import_commit(uuid,uuid,int,jsonb,boolean,jsonb);
drop function public.m4b_import_stage(uuid,uuid,uuid,uuid,jsonb);
drop function public.m4b_source_delete(uuid,uuid,int,text);
drop function public.m4b_source_uploaded(uuid,uuid,boolean);
drop function public.m4b_source_begin(uuid,uuid,uuid,text,text,text,bigint,text);
drop table public.timetable_import_rows;
drop table public.timetable_import_batches;
drop table public.academic_sources;
delete from storage.buckets where id='academic-sources';
commit;
