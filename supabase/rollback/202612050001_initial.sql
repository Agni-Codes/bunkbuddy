-- Destructive development rollback. Back up first if any real data exists.
-- Applied production migrations should be corrected with a new forward migration.
begin;
drop trigger bunkbuddy_create_profile on auth.users;
drop table public.academic_settings, public.sync_snapshots, public.sync_runs,
  public.targets, public.grade_results, public.assessment_scores,
  public.assessment_components, public.attendance, public.subjects,
  public.semesters, public.profiles;
drop function public.create_profile();
drop function public.advance_settings_revision();
commit;
