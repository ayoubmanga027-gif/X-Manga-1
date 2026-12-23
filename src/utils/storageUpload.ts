import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import { storage } from '../firebase';

const VPN_SAFE_UPLOAD_KEY = 'xmanga_vpn_direct_upload';
const IMAGE_EXTENSION_REGEX = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const STORAGE_PROBE_TTL_MS = 5 * 60 * 1000;
const STORAGE_PROBE_TIMEOUT_MS = 4000;

let cachedStorageAvailable: boolean | null = null;
let cachedStorageCheckedAt = 0;
let storageProbePromise: Promise<boolean> | null = null;

/**
 * Lightweight cached probe against the configured Firebase Storage bucket.
 * Returns true if the bucket exists (HTTP 200 or 403), false on 404 (not provisioned) or offline.
 */
export async function checkFirebaseStorageAvailable(force = false): Promise<boolean> {
  const bucket = (firebaseConfig.storageBucket || '').trim();
  if (!bucket) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

  if (!force && cachedStorageAvailable !== null && Date.now() - cachedStorageCheckedAt < STORAGE_PROBE_TTL_MS) {
    return cachedStorageAvailable;
  }
  if (storageProbePromise) return storageProbePromise;

  storageProbePromise = (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = window.setTimeout(() => controller?.abort(), STORAGE_PROBE_TIMEOUT_MS);
    try {
      const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o?maxResults=1`;
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller?.signal,
      });
      const exists = res.status !== 404 && res.status < 500;
      cachedStorageAvailable = exists;
      cachedStorageCheckedAt = Date.now();
      return exists;
    } catch {
      cachedStorageAvailable = false;
      cachedStorageCheckedAt = Date.now();
      return false;
    } finally {
      window.clearTimeout(timer);
      storageProbePromise = null;
    }
  })();

  return storageProbePromise;
}

export async function uploadRawFileToFirebaseStorage(
  file: File,
  storagePath: string
): Promise<string> {
  const storageRef = ref(storage, storagePath);
  const contentType = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg';
  const snapshot = await uploadBytes(storageRef, file, {
    contentType,
    cacheControl: 'public, max-age=31536000',
  });
  return getDownloadURL(snapshot.ref);
}

export function isVpnSafeUploadMode(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(VPN_SAFE_UPLOAD_KEY) === '1';
  } catch {
    return false;
  }
}

export function setVpnSafeUploadMode(enabled: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (enabled) {
      window.localStorage.setItem(VPN_SAFE_UPLOAD_KEY, '1');
    } else {
      window.localStorage.removeItem(VPN_SAFE_UPLOAD_KEY);
    }
    window.dispatchEvent(new CustomEvent('xmanga:permissions-changed'));
  } catch {
    // ignore storage access errors
  }
}

export function naturalCompareFilenames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export function sanitizeStorageFileName(rawName: string): string {
  const cleaned = rawName
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || `img_${Date.now()}.jpg`;
}

export function isLikelyImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  if (mime.startsWith('video/') || mime.startsWith('audio/') || mime === 'application/pdf' || mime.startsWith('text/')) {
    return false;
  }
  const name = file.name || '';
  if (IMAGE_EXTENSION_REGEX.test(name)) {
    return true;
  }
  // Android Photo Picker / DocumentProvider often omits MIME or extension (or sends application/octet-stream)
  return mime === '' || mime === 'application/octet-stream';
}

export function getReadableStorageError(error: unknown, isArabic: boolean): string {
  const msg = error instanceof Error ? error.message.toLowerCase() : '';

  if (msg.includes('decode') || msg.includes('image_decode_failed')) {
    return isArabic
      ? 'تعذر قراءة صيغة هذه الصورة في الجهاز. جرب صورة بصيغة JPG أو PNG أو WEBP.'
      : 'Could not decode this image format on this device. Try JPG, PNG, or WEBP.';
  }
  if (msg.includes('size') || msg.includes('large')) {
    return isArabic
      ? 'تعذر ضغط هذه الصورة ضمن حدود الحفظ؛ جرب صورة بدقة أقل قليلاً.'
      : 'Could not compress this image small enough; try another image.';
  }
  return isArabic
    ? 'تعذر معالجة الصورة المختارة. تأكد أنها صورة صالحة بصيغة JPG أو PNG أو WEBP.'
    : 'Could not process the selected image. Please ensure it is a valid JPG, PNG, or WEBP file.';
}

export function validateImageFile(file: File, isArabic: boolean): string | null {
  if (!isLikelyImageFile(file)) {
    return isArabic
      ? `الملف "${file.name}" ليس صورة صالحة.`
      : `"${file.name}" is not a valid image file.`;
  }
  return null;
}

type DecodedImageSource =
  | { kind: 'bitmap'; source: ImageBitmap; width: number; height: number }
  | { kind: 'img'; source: HTMLImageElement; width: number; height: number };

async function loadImageSource(file: File, maxDecodeWidth?: number): Promise<DecodedImageSource> {
  // Prefer native off-main-thread ImageBitmap with resizeWidth on large files so mobile WebViews
  // do not freeze or run out of RAM allocating multi-megapixel raw bitmaps across 40+ pages.
  if (typeof createImageBitmap === 'function') {
    if (maxDecodeWidth && file.size > 1_000_000) {
      try {
        const bitmap = await createImageBitmap(file, {
          resizeWidth: maxDecodeWidth,
          resizeQuality: 'medium',
        });
        return {
          kind: 'bitmap',
          source: bitmap,
          width: bitmap.width || maxDecodeWidth,
          height: bitmap.height || maxDecodeWidth,
        };
      } catch {
        // Browser may not support createImageBitmap resize options — fall through cleanly
      }
    }
    try {
      const bitmap = await createImageBitmap(file);
      return {
        kind: 'bitmap',
        source: bitmap,
        width: bitmap.width || 480,
        height: bitmap.height || 640,
      };
    } catch {
      // Fall through to standard HTMLImageElement decoding
    }
  }

  const fileMb = Math.max(1, file.size / (1024 * 1024));
  const timeoutMs = Math.max(20000, Math.min(180000, 15000 + Math.round(fileMb * 1500)));

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    let settled = false;
    const img = new Image();

    const finish = (ok: boolean, result?: HTMLImageElement) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore revoke errors
      }
      if (ok && result) {
        resolve({
          kind: 'img',
          source: result,
          width: result.naturalWidth || result.width || 480,
          height: result.naturalHeight || result.height || 640,
        });
      } else {
        reject(new Error('image_decode_failed'));
      }
    };

    const timer = window.setTimeout(() => finish(false), timeoutMs);

    img.onload = () => finish(true, img);
    img.onerror = () => {
      if (settled) return;
      img.onload = null;
      img.onerror = null;
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore revoke errors
      }
      // Primary ImageBitmap/objectURL decoders are unlimited; only guard the legacy FileReader fallback.
      if (file.size > 100 * 1024 * 1024) {
        finish(false);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (settled) return;
        if (typeof reader.result !== 'string') {
          finish(false);
          return;
        }
        const fallbackImg = new Image();
        fallbackImg.onload = () => finish(true, fallbackImg);
        fallbackImg.onerror = () => finish(false);
        fallbackImg.src = reader.result;
      };
      reader.onerror = () => finish(false);
      reader.readAsDataURL(file);
    };
    img.src = objectUrl;
  });
}

let webpSupportCached: boolean | null = null;

function supportsWebpEncoding(): boolean {
  if (webpSupportCached !== null) return webpSupportCached;
  if (typeof document === 'undefined') {
    webpSupportCached = false;
    return false;
  }
  try {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 4;
    const out = c.toDataURL('image/webp', 0.5);
    webpSupportCached = out.startsWith('data:image/webp;base64,');
  } catch {
    webpSupportCached = false;
  }
  return webpSupportCached;
}

function isSlowUploadConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (navigator.onLine === false) return true;
  const conn = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (!conn) return false;
  return Boolean(
    conn.saveData ||
      conn.effectiveType === 'slow-2g' ||
      conn.effectiveType === '2g' ||
      conn.effectiveType === '3g'
  );
}

async function compressWithPresets(
  file: File,
  presets: { maxW: number; maxH: number }[],
  qualitySteps: number[],
  maxTargetChars: number,
  hardMaxChars: number
): Promise<string> {
  const decoded = await loadImageSource(file, presets[0]?.maxW);
  const srcWidth = decoded.width;
  const srcHeight = decoded.height;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (decoded.kind === 'bitmap') decoded.source.close();
    throw new Error('image_decode_failed');
  }

  const useWebp = supportsWebpEncoding();
  const primaryMime = useWebp ? 'image/webp' : 'image/jpeg';
  const expectedPrefix = useWebp ? 'data:image/webp;base64,' : 'data:image/jpeg;base64,';

  try {
    let bestResult = '';
    for (const preset of presets) {
      const scale = Math.min(1, preset.maxW / srcWidth, preset.maxH / srcHeight);
      const targetW = Math.max(1, Math.round(srcWidth * scale));
      const targetH = Math.max(1, Math.round(srcHeight * scale));

      canvas.width = targetW;
      canvas.height = targetH;
      ctx.fillStyle = '#07090F';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(decoded.source, 0, 0, targetW, targetH);

      for (const q of qualitySteps) {
        let candidate = canvas.toDataURL(primaryMime, q);
        if (useWebp && !candidate.startsWith(expectedPrefix)) {
          candidate = canvas.toDataURL('image/jpeg', q);
        }
        if (!bestResult || candidate.length < bestResult.length) {
          bestResult = candidate;
        }
        if (candidate.length <= maxTargetChars) {
          return candidate;
        }
      }

      // Yield between resize presets so touch scroll and in-image spinners stay fluid on mobile
      await new Promise<void>((resolve) => window.setTimeout(resolve, 10));
    }

    if (bestResult && bestResult.length <= hardMaxChars) {
      return bestResult;
    }
    throw new Error('image_too_large_after_compression');
  } finally {
    if (decoded.kind === 'bitmap') {
      try {
        decoded.source.close();
      } catch {
        // ignore bitmap close errors
      }
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}

function isMobileOrConstrainedNetwork(): boolean {
  if (isSlowUploadConnection() || isVpnSafeUploadMode()) return true;
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile|; wv\)/i.test(navigator.userAgent);
}

export async function compressCoverImageToDataUrl(
  file: File,
  maxDataUrlLen?: number
): Promise<string> {
  const target = maxDataUrlLen ?? (isMobileOrConstrainedNetwork() ? 88000 : 125000);
  return compressWithPresets(
    file,
    [
      { maxW: 600, maxH: 860 },
      { maxW: 450, maxH: 640 },
      { maxW: 340, maxH: 480 },
      { maxW: 260, maxH: 370 },
    ],
    [0.78, 0.6, 0.42, 0.24],
    target,
    240000
  );
}

export async function compressChapterPageToDataUrl(
  file: File,
  maxDataUrlLen?: number
): Promise<string> {
  const target = maxDataUrlLen ?? (isMobileOrConstrainedNetwork() ? 280000 : 420000);
  return compressWithPresets(
    file,
    [
      { maxW: 1200, maxH: 2800 },
      { maxW: 1024, maxH: 2400 },
      { maxW: 880, maxH: 2050 },
      { maxW: 720, maxH: 1680 },
      { maxW: 580, maxH: 1360 },
      { maxW: 440, maxH: 1024 },
      { maxW: 320, maxH: 740 },
    ],
    [0.85, 0.74, 0.62, 0.48, 0.34, 0.22],
    target,
    760000
  );
}

/**
 * Uploads a cover image directly to Firebase Storage if enabled, otherwise encodes cleanly
 * to fit within the cover document size limit.
 */
export async function uploadCoverWithFallback(
  file: File,
  storagePath: string,
  onProgress?: (pct: number) => void
): Promise<{ url: string; usedLocalFallback: boolean }> {
  onProgress?.(20);
  const storageReady = await checkFirebaseStorageAvailable();
  if (storageReady) {
    try {
      const url = await uploadRawFileToFirebaseStorage(file, storagePath);
      onProgress?.(100);
      return { url, usedLocalFallback: false };
    } catch {
      // Storage bucket exists but rules/network rejected raw upload — fall back to Firestore data URL
    }
  }
  onProgress?.(55);
  const dataUrl = await compressCoverImageToDataUrl(file);
  onProgress?.(100);
  return { url: dataUrl, usedLocalFallback: true };
}

/**
 * Direct cloud upload for a single chapter page right at publish time.
 * Uploads the raw original file to Firebase Storage when the bucket is provisioned;
 * otherwise encodes one high-resolution page on-the-fly for Cloud Firestore chunks (<= 760KB).
 */
export async function uploadChapterPageWithFallback(
  file: File,
  storagePath: string,
  onStage?: (stage: 'uploading' | 'optimizing') => void
): Promise<{ url: string; usedLocalFallback: boolean }> {
  const storageReady = await checkFirebaseStorageAvailable();
  if (storageReady) {
    try {
      onStage?.('uploading');
      const url = await uploadRawFileToFirebaseStorage(file, storagePath);
      return { url, usedLocalFallback: false };
    } catch {
      // Fall back to high-res Firestore chunk encoding if Storage rules reject upload
    }
  }
  onStage?.('optimizing');
  const dataUrl = await compressChapterPageToDataUrl(file);
  return { url: dataUrl, usedLocalFallback: true };
}
