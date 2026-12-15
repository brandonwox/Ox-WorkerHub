-- Pass 74 — Photos and issues on standalone work requests (no parent job).
--
-- A work request created with "No parent job" had no task camera, no task
-- "+ Issue" and no Photos section: every photo and issue row required a job
-- (job_photos.job_id / job_issues.job_id NOT NULL). Now a row may belong to a
-- work request alone — job_id null, work_request_id set. At least one of the
-- two is required.
--
-- Additive only:
-- 1) job_id becomes nullable on job_photos and job_issues, with a check that
--    a row still points at a job or a work request.
-- 2) Indexes on work_request_id (the standalone rows are found by it).
-- 3) Deleting a work request deletes its standalone photos and issues first.
--    (work_request_id is ON DELETE SET NULL so a job's photos survive their
--    card's deletion; a standalone row would be left pointing at nothing, and
--    the check in 1 would refuse the SET NULL.)
--
-- RLS is unchanged: no photo/issue policy depends on job_id (see
-- 20260724150000_field_super_edit_all.sql and 20260906180000_job_issues_scheduler.sql),
-- and the job-photos storage policies don't depend on the path (standalone
-- files go under "wr-<work_request_id>/").

-- 1) Nullable job + "job or work request" check -------------------------------
alter table public.job_photos alter column job_id drop not null;
alter table public.job_issues alter column job_id drop not null;

alter table public.job_photos
  drop constraint if exists job_photos_job_or_work_request;
alter table public.job_photos
  add constraint job_photos_job_or_work_request
  check (job_id is not null or work_request_id is not null);

alter table public.job_issues
  drop constraint if exists job_issues_job_or_work_request;
alter table public.job_issues
  add constraint job_issues_job_or_work_request
  check (job_id is not null or work_request_id is not null);

-- 2) Lookups by work request ---------------------------------------------------
create index if not exists job_photos_work_request_id_idx
  on public.job_photos (work_request_id);
create index if not exists job_issues_work_request_id_idx
  on public.job_issues (work_request_id);

-- 3) A deleted work request takes its standalone photos and issues with it -----
create or replace function private.delete_standalone_work_request_media()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.job_photos
    where work_request_id = old.id and job_id is null;
  delete from public.job_issues
    where work_request_id = old.id and job_id is null;
  return old;
end;
$$;

drop trigger if exists work_requests_delete_standalone_media on public.work_requests;
create trigger work_requests_delete_standalone_media
  before delete on public.work_requests
  for each row execute function private.delete_standalone_work_request_media();
