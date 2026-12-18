-- Pass 80 — Security hardening: only real workers reach the data.
--
-- THE HOLE: the project allows public sign-ups (Authentication settings:
-- "Allow new users to sign up" is on, and Google sign-in is enabled), so ANY
-- Google account — or any email address someone can confirm — can get a
-- signed-in session. Such a session has no public.workers row, so
-- private.current_app_role() is NULL for it. The app shows it nothing, but the
-- API is another matter: every blanket `using (true)` SELECT policy
-- (workers — including hourly_rate, emails, phones — jobs, work_requests,
-- crews, schedule_assignments, job_photos, job_issues, job_documents, …)
-- answered it, `notifications_insert with check (true)` let it push any text
-- to any worker's phone, and the job-photos storage policies let it upload,
-- list and OVERWRITE every photo file. The same is true of a worker the
-- Operator removed: deleting the workers row leaves the auth account and its
-- password working.
--
-- THE FIX (additive — no table, column or existing policy changes):
--
-- 1) One RESTRICTIVE policy per table: "the caller has a workers row".
--    Restrictive policies are AND-ed with the existing permissive ones, so
--    every real worker keeps exactly the access they have today (every role,
--    including developer and finance_manager, has a workers row), and a
--    session without a row gets nothing. Service-role calls (Edge Functions),
--    SECURITY DEFINER triggers/functions and pg_cron jobs bypass RLS as
--    before. Realtime applies RLS too, so a non-worker's channels stay silent.
--
-- 2) Storage (job-photos / job-documents buckets):
--      * job-photos uploads and listings require a worker (documents already
--        did for uploads: `role <> 'installer'` is false for a NULL role).
--      * Overwriting an existing file (the UPDATE path of the app's upsert
--        uploads) is limited to the file's own uploader. Every upload in the
--        app writes a fresh uuid path, so the UPDATE path is only ever the
--        same worker retrying a half-failed upload of their own file — that
--        keeps working; overwriting someone else's photo or PDF no longer does.
--    Public URLs are unchanged (both buckets stay public — paths carry
--    unguessable uuids), so every photo/document link the app renders works.
--
-- Safe to re-run: every policy is dropped before it is (re)created.
-- Apply BEFORE nothing in particular — no client change depends on it — but
-- after hours, like every migration (docs/Dev-Tracker.md, Pass 80 block).

-- ===========================================================================
-- 1) Restrictive "workers only" policy on every app table.
-- ===========================================================================
do $$
declare
  t text;
begin
  foreach t in array array[
    'workers',
    'jobs',
    'work_requests',
    'crews',
    'crew_members',
    'daily_crews',
    'daily_crew_members',
    'schedule_assignments',
    'timesheets',
    'notifications',
    'job_field_supers',
    'job_photos',
    'job_issues',
    'job_documents',
    'push_tokens',
    'calendar_tasks'
  ]
  loop
    -- Skip a table that doesn't exist (keeps the migration portable).
    if to_regclass(format('public.%I', t)) is null then
      continue;
    end if;
    execute format('drop policy if exists %I on public.%I', t || '_workers_only', t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated '
      || 'using ((select private.current_app_role()) is not null) '
      || 'with check ((select private.current_app_role()) is not null)',
      t || '_workers_only',
      t
    );
  end loop;
end $$;

-- ===========================================================================
-- 2) Storage policies. Previous definitions: 20260709140000_job_photos.sql,
--    20260710210000 / 20260710230000 (job-photos update/select),
--    20260721180000_shower_layout_document_editing.sql (job-documents
--    select/update). Insert/delete policies not listed here are unchanged.
-- ===========================================================================

-- job-photos: uploads by workers only.
drop policy if exists job_photos_objects_insert on storage.objects;
create policy job_photos_objects_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'job-photos'
    and (select private.current_app_role()) is not null
  );

-- job-photos: reads/listing through the API by workers only (public URLs are
-- unaffected — the bucket stays public).
drop policy if exists job_photos_objects_select on storage.objects;
create policy job_photos_objects_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'job-photos'
    and (select private.current_app_role()) is not null
  );

-- job-photos: overwrite only your own file (the upsert-retry path).
drop policy if exists job_photos_objects_update on storage.objects;
create policy job_photos_objects_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'job-photos'
    and owner_id = (select auth.uid()::text)
    and (select private.current_app_role()) is not null
  )
  with check (
    bucket_id = 'job-photos'
    and owner_id = (select auth.uid()::text)
    and (select private.current_app_role()) is not null
  );

-- job-documents: reads/listing through the API by workers only.
drop policy if exists job_documents_objects_select on storage.objects;
create policy job_documents_objects_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'job-documents'
    and (select private.current_app_role()) is not null
  );

-- job-documents: overwrite only your own file (installers never upload
-- documents, so they never reach this path).
drop policy if exists job_documents_objects_update on storage.objects;
create policy job_documents_objects_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'job-documents'
    and owner_id = (select auth.uid()::text)
    and (select private.current_app_role()) <> 'installer'
  )
  with check (
    bucket_id = 'job-documents'
    and owner_id = (select auth.uid()::text)
    and (select private.current_app_role()) <> 'installer'
  );
