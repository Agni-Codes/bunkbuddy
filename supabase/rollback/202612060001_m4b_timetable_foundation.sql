-- DESTRUCTIVE D1-only development reversal. Back up D1 data first.
-- Do not use if later migrations reference these objects; use a new corrective migration.
begin;
drop function public.m4b_save_timetable(text,uuid,int,jsonb,boolean);
drop function public.m4b_timetable_warnings(text,uuid);
-- No CASCADE: unexpected downstream dependencies must stop this reversal.
drop table public.timetable_exceptions;
drop table public.timetable_entries;
drop table public.timetable_versions;
drop table public.academic_sections;
drop table public.calendar_revisions;
drop function public.m4b_audit_record();
drop function public.m4b_guard_record();
alter table public.subjects drop constraint subjects_owner_semester_id_key;
commit;
