export type PermBucket = 'allowed' | 'limited' | 'ask' | 'not_allowed';
export type PermKey = 'notifications' | 'photos' | 'location' | 'contacts';

export interface PermOverrides {
  notifications?: PermBucket;
  photos?: PermBucket;
  location?: PermBucket;
  contacts?: PermBucket;
}

export const PERM_STORAGE_KEY = 'xmanga_app_permissions_v2';
export const PAUSE_UNUSED_KEY = 'xmanga_pause_unused_app_v1';
export const SPECIFIC_PHOTOS_COUNT_KEY = 'xmanga_specific_photos_count_v1';
export const PERMISSIONS_CHANGED_EVENT = 'xmanga:permissions-changed';

export function readPermOverrides(): PermOverrides {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(PERM_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as PermOverrides;
  } catch {
    return {};
  }
}

export function writePermOverrides(next: PermOverrides): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(PERM_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT));
  } catch {
    // ignore storage write errors
  }
}

export function getPhotosPermissionBucket(): PermBucket {
  const overrides = readPermOverrides();
  return overrides.photos || 'allowed';
}

export function isPhotosUploadAllowed(): boolean {
  return getPhotosPermissionBucket() !== 'not_allowed';
}

export function setPhotosPermissionBucket(bucket: PermBucket): void {
  const current = readPermOverrides();
  writePermOverrides({ ...current, photos: bucket });
}

export function getSpecificPhotosCount(): number {
  try {
    if (typeof window === 'undefined') return 0;
    const raw = window.localStorage.getItem(SPECIFIC_PHOTOS_COUNT_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
  } catch {
    return 0;
  }
}

export function setSpecificPhotosCount(count: number): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(SPECIFIC_PHOTOS_COUNT_KEY, String(Math.max(0, Math.trunc(count))));
    window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT));
  } catch {
    // ignore storage write errors
  }
}
