-- Empty, disposable databases only. Preserve real marks and history, and fix forward.
begin;
lock table public.attendance_marks, public.attendance_mark_history in access exclusive mode;
do $$
begin
  if exists (select 1 from public.attendance_marks) or exists (select 1 from public.attendance_mark_history) then
    raise exception 'D5 data exists. Preserve attendance history and recover forward.' using errcode = '55000';
  end if;
end;
$$;
drop function public.m4c_save_attendance(uuid,date,text,integer,integer,integer,uuid,integer,boolean);
drop function public.m4c_countable_attendance(uuid);
drop function public.m4c_slot_peers(public.attendance_marks);
drop function public.m4c_block_reason(public.attendance_marks);
drop function public.m4c_effects(uuid,uuid,date);
drop trigger m4c_history_immutable on public.attendance_mark_history;
drop trigger m4c_history_no_truncate on public.attendance_mark_history;
drop trigger m4c_mark_history on public.attendance_marks;
drop function public.m4c_guard_history();
drop function public.m4c_record_mark();
drop table public.attendance_mark_history;
drop table public.attendance_marks;
commit;
