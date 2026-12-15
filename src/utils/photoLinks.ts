/**
 * Photos and issues normally belong to a parent job. A STANDALONE work request
 * (created with "No parent job") has none, so its photos and issues carry the
 * work request alone — these helpers cover the places that need a job id.
 */

/** The camera route's [jobId] segment when the photos have no parent job. */
export const NO_JOB_ROUTE_ID = 'no-job';

/** The camera route's [jobId] param for an optional job id. */
export function cameraJobParam(jobId: string | undefined): string {
  return jobId || NO_JOB_ROUTE_ID;
}

/** The job id a camera route param stands for (undefined for "no job"). */
export function jobIdFromCameraParam(
  param: string | undefined
): string | undefined {
  return param && param !== NO_JOB_ROUTE_ID ? param : undefined;
}

/**
 * The job-photos bucket folder a photo's file goes in: its job's id, or
 * "wr-<workRequestId>" for a standalone work request's photo.
 */
export function photoStorageFolder(photo: {
  jobId?: string;
  workRequestId?: string;
}): string {
  if (photo.jobId) return photo.jobId;
  return `wr-${photo.workRequestId ?? 'unlinked'}`;
}
