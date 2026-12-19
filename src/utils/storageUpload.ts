import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { storage } from '../firebase';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB per page/cover
const STORAGE_TIMEOUT_MS = 4500;
const IMAGE_EXTENSION_REGEX = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;

let storageUnavailableThisSession = false;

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
  const hasImageExt = IMAGE_EXTENSION_REGEX.test(file.name || '');
  return hasImageExt && (mime === '' || mime === 'application/octet-stream');
}

export function getReadableStorageError(error: unknown, isArabic: boolean): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : '';

  if (code === 'storage/unauthorized' || msg.includes('permission') || msg.includes('unauthorized')) {
    return isArabic
      ? 'رفع الصور متوقف حالياً في Firebase Storage؛ فعّل Storage وقواعد الكتابة للمالك في Firebase Console، أو استخدم استيراد الروابط المباشرة بالأسفل.'
      : 'Firebase Storage denied upload. Enable Storage & owner write rules in Firebase Console, or use bulk direct HTTPS URLs below.';
  }
  if (code === 'storage/bucket-not-found' || code === 'storage/project-not-found') {
    return isArabic
      ? 'مساحة Firebase Storage غير مفعلة بعد لهذا المشروع. فعّلها من Firebase Console أو استخدم الروابط المباشرة.'
      : 'Firebase Storage bucket is not initialized yet. Enable it in Firebase Console or paste direct image URLs.';
  }
  if (code === 'storage/quota-exceeded') {
    return isArabic
      ? 'تم تجاوز المساحة المجانية لـ Firebase Storage.'
      : 'Firebase Storage free-tier quota exceeded.';
  }
  if (msg.includes('chapter_budget_exceeded')) {
    return isArabic
      ? 'تم بلوغ الحد الأقصى لحجم الفصل الواحد في قاعدة البيانات (~800 كيلوبايت بدون Storage). يمكنك رفع فصول أصغر أو استخدام روابط صور مباشرة للـ 120 صفحة.'
      : 'Reached the single-chapter database size limit (~800 KB without Storage). Split into smaller chapters or use direct image URLs.';
  }
  if (msg.includes('decode') || msg.includes('image_decode_failed')) {
    return isArabic
      ? 'تعذر قراءة صيغة هذه الصورة في المتصفح. جرب صورة بصيغة JPG أو PNG أو WEBP.'
      : 'Could not decode this image format in the browser. Try JPG, PNG, or WEBP.';
  }
  if (msg.includes('size') || msg.includes('large')) {
    return isArabic
      ? 'حجم إحدى الصور أكبر من الحد المسموح (25 ميجابايت).'
      : 'Image file exceeds the 25 MB limit.';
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
  if (file.size > MAX_IMAGE_BYTES) {
    return isArabic
      ? `الصورة "${file.name}" تتجاوز 25 ميجابايت.`
      : `"${file.name}" exceeds the 25 MB limit.`;
  }
  return null;
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') {
          reject(new Error('image_decode_failed'));
          return;
        }
        const fallbackImg = new Image();
        fallbackImg.onload = () => resolve(fallbackImg);
        fallbackImg.onerror = () => reject(new Error('image_decode_failed'));
        fallbackImg.src = reader.result;
      };
      reader.onerror = () => reject(new Error('image_decode_failed'));
      reader.readAsDataURL(file);
    };
    img.src = objectUrl;
  });
}

async function compressWithPresets(
  file: File,
  presets: { maxW: number; maxH: number }[],
  qualitySteps: number[],
  maxTargetChars: number,
  hardMaxChars: number
): Promise<string> {
  const img = await loadImageElement(file);
  const srcWidth = img.naturalWidth || img.width || 480;
  const srcHeight = img.naturalHeight || img.height || 640;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('image_decode_failed');
  }

  let bestResult = '';
  for (const preset of presets) {
    const scale = Math.min(1, preset.maxW / srcWidth, preset.maxH / srcHeight);
    const targetW = Math.max(1, Math.round(srcWidth * scale));
    const targetH = Math.max(1, Math.round(srcHeight * scale));

    canvas.width = targetW;
    canvas.height = targetH;
    ctx.fillStyle = '#07090F';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const q of qualitySteps) {
      const candidate = canvas.toDataURL('image/jpeg', q);
      bestResult = candidate;
      if (candidate.length <= maxTargetChars) {
        return candidate;
      }
    }
  }

  if (bestResult && bestResult.length <= hardMaxChars) {
    return bestResult;
  }
  throw new Error('image_too_large_after_compression');
}

export async function compressCoverImageToDataUrl(
  file: File,
  maxDataUrlLen = 220000
): Promise<string> {
  return compressWithPresets(
    file,
    [
      { maxW: 640, maxH: 920 },
      { maxW: 520, maxH: 740 },
      { maxW: 420, maxH: 600 },
      { maxW: 340, maxH: 480 },
      { maxW: 260, maxH: 380 },
    ],
    [0.86, 0.76, 0.65, 0.54, 0.42],
    maxDataUrlLen,
    260000
  );
}

export async function compressChapterPageToDataUrl(
  file: File,
  maxDataUrlLen = 24000
): Promise<string> {
  return compressWithPresets(
    file,
    [
      { maxW: 720, maxH: 1080 },
      { maxW: 560, maxH: 840 },
      { maxW: 440, maxH: 660 },
      { maxW: 340, maxH: 520 },
    ],
    [0.72, 0.6, 0.5, 0.4, 0.32],
    maxDataUrlLen,
    Math.min(60000, Math.max(maxDataUrlLen, 36000))
  );
}

export async function uploadImageToStorage(
  file: File,
  storagePath: string,
  onProgress?: (pct: number) => void,
  timeoutMs = STORAGE_TIMEOUT_MS
): Promise<string> {
  const storageRef = ref(storage, storagePath);
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const task = uploadBytesResumable(storageRef, file, {
      contentType: file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg',
      cacheControl: 'public,max-age=31536000',
    });

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        task.cancel();
      } catch {
        // ignore cancel errors
      }
      reject(new Error('storage/timeout'));
    }, timeoutMs);

    const cleanup = () => window.clearTimeout(timer);

    task.on(
      'state_changed',
      (snapshot) => {
        if (settled) return;
        if (onProgress && snapshot.totalBytes > 0) {
          const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
          onProgress(pct);
        }
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
      async () => {
        if (settled) return;
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          settled = true;
          cleanup();
          resolve(url);
        } catch (err) {
          settled = true;
          cleanup();
          reject(err);
        }
      }
    );
  });
}

export async function uploadCoverWithFallback(
  file: File,
  storagePath: string,
  onProgress?: (pct: number) => void
): Promise<{ url: string; usedLocalFallback: boolean }> {
  if (!storageUnavailableThisSession) {
    try {
      const url = await uploadImageToStorage(file, storagePath, onProgress, STORAGE_TIMEOUT_MS);
      return { url, usedLocalFallback: false };
    } catch {
      storageUnavailableThisSession = true;
    }
  }

  onProgress?.(55);
  const dataUrl = await compressCoverImageToDataUrl(file);
  onProgress?.(100);
  return { url: dataUrl, usedLocalFallback: true };
}

export async function uploadChapterPageWithFallback(
  file: File,
  storagePath: string,
  maxFallbackChars = 24000
): Promise<{ url: string; usedLocalFallback: boolean }> {
  if (!storageUnavailableThisSession) {
    try {
      const url = await uploadImageToStorage(file, storagePath, undefined, STORAGE_TIMEOUT_MS);
      return { url, usedLocalFallback: false };
    } catch {
      storageUnavailableThisSession = true;
    }
  }

  if (maxFallbackChars < 9000) {
    throw new Error('chapter_budget_exceeded');
  }
  const dataUrl = await compressChapterPageToDataUrl(file, maxFallbackChars);
  return { url: dataUrl, usedLocalFallback: true };
}
