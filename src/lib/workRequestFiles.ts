import { compressJobPhoto, PickedJobMedia } from '@/lib/photoCapture';
import { useAppStore } from '@/store/useAppStore';
import { WorkRequest } from '@/types';

/**
 * Web only (the console): attach files the user dropped onto (or picked for)
 * a work request.
 *
 * - Images and videos join the card's Photos — the same path as its "Upload
 *   images" button (compressed like picked images; on the parent job's photo
 *   wall too when the card has a job).
 * - PDFs become the card's Files (job_documents linked to the card; in the
 *   parent job's Documents too when it has one), titled by the file name.
 * - Anything else is skipped with a warning naming it.
 *
 * Ends with one flash summing up what was attached.
 */
export async function attachFilesToWorkRequest(
  card: WorkRequest,
  files: File[]
): Promise<void> {
  const { addJobPhotos, addJobDocument, flash } = useAppStore.getState();
  const media: PickedJobMedia[] = [];
  const pdfs: File[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    const type = fileType(file);
    if (type === 'application/pdf') {
      pdfs.push(file);
    } else if (BROWSER_IMAGES.includes(type)) {
      try {
        media.push({
          uri: await compressJobPhoto(URL.createObjectURL(file)),
          isVideo: false,
        });
      } catch (e) {
        console.error('Could not process dropped image:', e);
        skipped.push(file.name);
      }
    } else if (type.startsWith('video/')) {
      media.push({ uri: URL.createObjectURL(file), isVideo: true });
    } else {
      skipped.push(file.name);
    }
  }

  let photoCount = 0;
  if (media.length > 0) {
    const ids = await addJobPhotos({
      jobId: card.jobId,
      workRequestId: card.id,
      items: media,
    });
    photoCount = ids.length;
  }

  let pdfCount = 0;
  for (const pdf of pdfs) {
    const ok = await addJobDocument({
      jobId: card.jobId,
      workRequestId: card.id,
      kind: 'pdf',
      title: pdf.name.replace(/\.[^.]+$/, '') || 'PDF',
      localUri: URL.createObjectURL(pdf),
      contentType: 'application/pdf',
    });
    if (ok) pdfCount += 1;
  }

  const parts = [
    photoCount > 0 && `${photoCount} ${photoCount === 1 ? 'photo' : 'photos'}`,
    pdfCount > 0 && `${pdfCount} ${pdfCount === 1 ? 'PDF' : 'PDFs'}`,
  ].filter(Boolean);
  // One flash (a second would replace the first).
  const attached =
    parts.length > 0 ? `Attached ${parts.join(' and ')} to "${card.title}"` : '';
  const refused =
    skipped.length > 0
      ? `Couldn't attach ${skipped.join(', ')} — only images (JPG, PNG, WebP, GIF), videos and PDFs can be attached`
      : '';
  if (refused) {
    flash(attached ? `${attached}. ${refused}` : refused, 'warning');
  } else if (attached) {
    flash(attached, 'success');
  }
}

/** Image types the browser can decode (and so compress) — not HEIC/TIFF. */
const BROWSER_IMAGES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
];

/** The file's MIME type, falling back to its extension (some drags omit it). */
function fileType(file: File): string {
  if (file.type) return file.type.toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const byExt: Record<string, string> = {
    pdf: 'application/pdf',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
  };
  return byExt[ext] ?? '';
}
