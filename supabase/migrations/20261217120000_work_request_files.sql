-- Pass 77 — Files (PDFs) attached to work requests.
--
-- Office roles drop files onto a work request in the console. Images and
-- videos join the card's Photos (job_photos, unchanged); PDFs become
-- job_documents rows linked to the card. A card with a parent job also
-- carries that job's id, so the file shows in the job's Documents too; a
-- standalone card ("No parent job") has no job — job_id null.
--
-- Additive only:
-- 1) job_documents.work_request_id (ON DELETE SET NULL, so a job's document
--    outlives its card's deletion, like job_photos).
-- 2) job_id becomes nullable, with a check that a row still points at a job
--    or a work request.
-- 3) Index on work_request_id.
-- 4) Deleting a work request also deletes its standalone documents (the SET
--    NULL in 1 would leave them pointing at nothing, which the check in 2
--    refuses) — the Pass 74 trigger function gains a third delete.
--
-- RLS is unchanged: no job_documents policy depends on job_id (see
-- 20260724150000_field_super_edit_all.sql), and the job-documents storage
-- policies don't depend on the path (standalone files go under
-- "wr-<work_request_id>/").

-- 1) + 2) Work request link, nullable job, "job or work request" check --------
alter table public.job_documents
  add column if not exists work_request_id uuid
    references public.work_requests (id) on delete set null;

alter table public.job_documents alter column job_id drop not null;

alter table public.job_documents
  drop constraint if exists job_documents_job_or_work_request;
alter table public.job_documents
  add constraint job_documents_job_or_work_request
  check (job_id is not null or work_request_id is not null);

-- 3) Lookups by work request ---------------------------------------------------
create index if not exists job_documents_work_request_id_idx
  on public.job_documents (work_request_id);

-- 4) A deleted work request takes its standalone media AND documents with it --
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
  delete from public.job_documents
    where work_request_id = old.id and job_id is null;
  return old;
end;
$$;
