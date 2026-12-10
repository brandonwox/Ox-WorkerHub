import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

/**
 * Image intake for job photos: everything that enters the upload queue funnels
 * through {@link compressJobPhoto} so uploads stay fast on jobsite cell signal.
 */

/** Longest edge a stored job photo keeps. */
const MAX_WIDTH = 1600;
const JPEG_QUALITY = 0.8;

/**
 * Downscale a captured/picked image to at most {@link MAX_WIDTH}px wide and
 * re-encode as JPEG. `width` (when the source reports it) skips the resize for
 * images already small enough.
 */
export async function compressJobPhoto(
  uri: string,
  width?: number
): Promise<string> {
  const actions =
    width && width <= MAX_WIDTH ? [] : [{ resize: { width: MAX_WIDTH } }];
  const result = await manipulateAsync(uri, actions, {
    compress: JPEG_QUALITY,
    format: SaveFormat.JPEG,
  });
  return result.uri;
}

/**
 * Open the OS camera to take ONE photo and return its compressed local uri.
 * On web (a phone running the web app) the browser's file input opens the
 * phone camera directly; it needs no camera permission, and asking for one
 * first would use up the tap the browser requires to open the camera. Returns null when cancelled or permission is denied. Used for
 * single reference shots (e.g. the flashing material photo) — the multi-shot
 * in-app camera lives at /camera/[jobId].
 */
export async function captureSingleJobPhoto(): Promise<string | null> {
  if (Platform.OS !== 'web') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return null;
  }
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 1,
  });
  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  try {
    return await compressJobPhoto(asset.uri, asset.width);
  } catch (e) {
    console.error('Could not process captured image:', e);
    return null;
  }
}

/**
 * Pick ONE photo from the gallery (native) or file system (web) and return its
 * compressed local uri, or null when cancelled.
 */
export async function pickSingleJobPhoto(): Promise<string | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: false,
    quality: 1,
  });
  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  try {
    return await compressJobPhoto(asset.uri, asset.width);
  } catch (e) {
    console.error('Could not process picked image:', e);
    return null;
  }
}

/** One picked media file, ready for addJobPhotos. */
export interface PickedJobMedia {
  uri: string;
  isVideo: boolean;
}

/**
 * Let the user pick photos AND videos from their gallery (native) or file
 * system (web), ready for the upload queue. Images are compressed; videos are
 * passed through as-is (no on-device transcode — addJobPhotos enforces the
 * upload size cap). Returns [] when the picker is cancelled or permission is
 * denied.
 */
export async function pickJobPhotos(): Promise<PickedJobMedia[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    allowsMultipleSelection: true,
    quality: 1,
    // iOS: deliver the most COMPATIBLE representation — HEVC videos are
    // transcoded to H.264 on export so they play everywhere (desktop web
    // included). Android videos are H.264 MP4 already; ignored there.
    preferredAssetRepresentationMode:
      ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });
  if (result.canceled) return [];
  return toQueueItems(result.assets);
}

/**
 * Web only (a phone running the web app): open the phone camera through the
 * browser for ONE photo or video, ready for the upload queue — the web
 * stand-in for the in-app camera (see components/photos/WebCaptureScreen).
 * Must be called straight from a tap. Returns [] when cancelled.
 */
export async function captureJobMediaWeb(): Promise<PickedJobMedia[]> {
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images', 'videos'],
    quality: 1,
  });
  if (result.canceled) return [];
  return toQueueItems(result.assets);
}

/** Compress images; pass videos through (addJobPhotos enforces the size cap). */
async function toQueueItems(
  assets: ImagePicker.ImagePickerAsset[]
): Promise<PickedJobMedia[]> {
  const items: PickedJobMedia[] = [];
  for (const asset of assets) {
    if (asset.type === 'video') {
      items.push({ uri: asset.uri, isVideo: true });
      continue;
    }
    try {
      items.push({
        uri: await compressJobPhoto(asset.uri, asset.width),
        isVideo: false,
      });
    } catch (e) {
      console.error('Could not process picked image:', e);
    }
  }
  return items;
}
