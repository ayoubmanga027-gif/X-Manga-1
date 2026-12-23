export const ADMIN_ROOT_EMAIL = 'ayoubmanga027@gmail.com';

// Verbatim constraints synced with firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  idMax: 128,
  displayNameMax: 80,
  titleMax: 140,
  authorMax: 100,
  studioMax: 80,
  synopsisMax: 2500,
  genreMax: 60,
  tagMax: 30,
  tagsCountMax: 6,
  urlMax: 1024,
  coverDataUrlMax: 260000,
  pageDataUrlMax: 780000,
  commentMax: 800,
  reportDetailsMax: 400,
  adLabelMax: 40,
  btnLabelMax: 30,
  heroBtnLabelMax: 40,
  pagesMax: 120,
  notificationTitleMax: 100,
  notificationMessageMax: 600,
  adIdentifierMax: 80,
} as const;

const EXTERNAL_URL_REGEX = /^https?:\/\/[^\s"'<>`]+$/;
const BUNDLED_ASSET_REGEX = /^\/src\/assets\/images\/[a-zA-Z0-9_\-]+\.(jpg|jpeg|png|webp)$/;
const SAFE_COVER_DATA_URL_REGEX = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const CHUNK_POINTER_REGEX = /^chunk:\/\/[a-zA-Z0-9_\-]+\/[0-9]+$/;
const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
const AD_IDENTIFIER_REGEX = /^[a-zA-Z0-9_\-]*$/;

export function isValidId(id: string): boolean {
  return id.length >= 1 && id.length <= BLUEPRINT_LIMITS.idMax && VALID_ID_REGEX.test(id);
}

export function sanitizeAdIdentifier(raw: string | undefined | null): string {
  const cleaned = (raw || '').trim().replace(/[^a-zA-Z0-9_\-]/g, '');
  return cleaned.slice(0, BLUEPRINT_LIMITS.adIdentifierMax);
}

export function isValidAdIdentifier(raw: string | undefined | null): boolean {
  const val = (raw || '').trim();
  return val.length <= BLUEPRINT_LIMITS.adIdentifierMax && AD_IDENTIFIER_REGEX.test(val);
}

const DOMAIN_WITHOUT_SCHEME_REGEX = /^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#][^\s"'<>`]*)?$/i;
const FACEBOOK_HOST_REGEX = /(^|\.)(facebook\.com|fb\.com|fb\.watch|fb\.gg|fbcdn\.net|messenger\.com)$/i;

export function normalizeExternalUrl(raw: string | undefined | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (DOMAIN_WITHOUT_SCHEME_REGEX.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function isFacebookUrl(raw: string | undefined | null): boolean {
  const normalized = normalizeExternalUrl(raw);
  if (!normalized || !EXTERNAL_URL_REGEX.test(normalized)) return false;
  try {
    const parsed = new URL(normalized);
    return FACEBOOK_HOST_REGEX.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function isSafeExternalUrl(url: string): boolean {
  const trimmed = normalizeExternalUrl(url);
  return (
    trimmed.length >= 8 &&
    trimmed.length <= BLUEPRINT_LIMITS.urlMax &&
    EXTERNAL_URL_REGEX.test(trimmed)
  );
}

export function isOptionalSafeExternalUrl(url: string): boolean {
  const trimmed = normalizeExternalUrl(url);
  if (trimmed === '') return true;
  return isSafeExternalUrl(trimmed);
}

export function isSafeMediaUrl(url: string): boolean {
  const trimmed = normalizeExternalUrl(url);
  if (trimmed.length < 5 || trimmed.length > BLUEPRINT_LIMITS.urlMax) return false;
  return EXTERNAL_URL_REGEX.test(trimmed) || BUNDLED_ASSET_REGEX.test(trimmed);
}

export function isSafeCoverUrl(url: string): boolean {
  const trimmed = url.trim();
  if (isSafeMediaUrl(trimmed)) return true;
  return (
    trimmed.length >= 30 &&
    trimmed.length <= BLUEPRINT_LIMITS.coverDataUrlMax &&
    SAFE_COVER_DATA_URL_REGEX.test(trimmed)
  );
}

export function isSafeChapterPageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (isSafeMediaUrl(trimmed)) return true;
  if (trimmed.length >= 10 && trimmed.length <= 80 && CHUNK_POINTER_REGEX.test(trimmed)) {
    return true;
  }
  return (
    trimmed.length >= 30 &&
    trimmed.length <= BLUEPRINT_LIMITS.pageDataUrlMax &&
    SAFE_COVER_DATA_URL_REGEX.test(trimmed)
  );
}

export function sanitizeExternalHref(url: string | undefined | null): string | null {
  if (!url) return null;
  const trimmed = normalizeExternalUrl(url);
  if (!isSafeExternalUrl(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const DATA_IMAGE_PREFIX_REGEX = /^data:image\/(jpeg|jpg|png|webp|gif|avif);base64,/i;

const SAFE_BLOB_URL_REGEX = /^blob:[^\s"'<>`]+$/;

export function sanitizeMediaSrc(url: string | undefined | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('blob:') && SAFE_BLOB_URL_REGEX.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.length >= 30 && trimmed.length <= 900000 && DATA_IMAGE_PREFIX_REGEX.test(trimmed)) {
    return trimmed.replace(/\s+/g, '');
  }
  if (!isSafeMediaUrl(trimmed)) return null;
  if (BUNDLED_ASSET_REGEX.test(trimmed)) {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
    return `${base}${trimmed}`;
  }
  return sanitizeExternalHref(trimmed);
}

export function generateSafeId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 24) || 'item';
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${cleanPrefix}_${ts}_${rand}`;
}

export function clampText(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function parseTagsInput(raw: string): string[] {
  return raw
    .split(/[،,]/)
    .map((t) => clampText(t, BLUEPRINT_LIMITS.tagMax))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.tagsCountMax);
}
