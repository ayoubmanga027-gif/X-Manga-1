import { isSafeExternalUrl, normalizeExternalUrl, sanitizeAdIdentifier } from './security';

export interface ParsedAdsterraSnippet {
  ok: boolean;
  scriptUrl: string;
  key: string;
  containerId: string;
  width: number;
  height: number;
}

/**
 * Extracts validated Adsterra Banner / Native Banner fields from a pasted HTML/JS snippet
 * or direct invoke.js URL so the admin never has to hand-edit code.
 */
export function parseAdsterraSnippet(rawInput: string): ParsedAdsterraSnippet {
  const input = (rawInput || '').trim();
  if (!input) {
    return { ok: false, scriptUrl: '', key: '', containerId: '', width: 320, height: 50 };
  }

  // 1. Extract script src="..." or standalone URL
  let rawSrc = '';
  const srcMatch = input.match(/<script[^>]+src\s*=\s*["']([^"']+)["']/i);
  if (srcMatch?.[1]) {
    rawSrc = srcMatch[1].trim();
  } else {
    const directUrlMatch = input.match(/(?:https?:)?\/\/[^\s"'<>`]+\.js(?:\?[^\s"'<>`]*)?/i);
    if (directUrlMatch?.[0]) {
      rawSrc = directUrlMatch[0].trim();
    } else if (!input.includes('<') && !input.includes(' ')) {
      rawSrc = input;
    }
  }

  const normalizedSrc = normalizeExternalUrl(
    rawSrc.replace(/^\/\//, 'https://').replace(/^http:\/\//i, 'https://')
  );
  const scriptUrl = isSafeExternalUrl(normalizedSrc) ? normalizedSrc : '';

  // 2. Extract Native Banner container id (e.g. <div id="container-xxxx"></div>)
  const containerMatch = input.match(/id\s*=\s*["']?(container-[a-zA-Z0-9_\-]+)["']?/i);
  const containerId = sanitizeAdIdentifier(containerMatch?.[1] || '');

  // 3. Extract atOptions.key (only for standard iframe banners, never stale-carried onto Native)
  let rawKey = '';
  if (!containerId) {
    const keyMatch = input.match(/['"]?key['"]?\s*:\s*['"]([a-zA-Z0-9_\-]{6,80})['"]/i);
    if (keyMatch?.[1]) {
      rawKey = keyMatch[1];
    } else if (scriptUrl) {
      const pathKeyMatch = scriptUrl.match(/\/([a-f0-9]{24,48})\/invoke\.js/i);
      if (pathKeyMatch?.[1]) {
        rawKey = pathKeyMatch[1];
      }
    }
  }
  const key = sanitizeAdIdentifier(rawKey);

  // 4. Extract dimensions ('width': 320, 'height': 50)
  const widthMatch = input.match(/['"]?width['"]?\s*:\s*(\d{2,4})/i);
  const heightMatch = input.match(/['"]?height['"]?\s*:\s*(\d{2,4})/i);

  let width = widthMatch?.[1] ? Math.min(1200, Math.max(0, Number(widthMatch[1]))) : 0;
  let height = heightMatch?.[1] ? Math.min(600, Math.max(0, Number(heightMatch[1]))) : 0;

  // Smart defaults for Native Banner vs standard Banner
  if (containerId) {
    width = 0;
    if (height === 0) height = 110;
  } else if (width === 0 && height === 0) {
    width = 320;
    height = 50;
  }

  const ok = Boolean(scriptUrl);
  return {
    ok,
    scriptUrl,
    key,
    containerId,
    width,
    height,
  };
}
