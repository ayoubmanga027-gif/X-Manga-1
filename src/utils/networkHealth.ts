import firebaseConfig from '../../firebase-applet-config.json';
import { isVpnSafeUploadMode } from './storageUpload';

export type NetworkTier = 'offline' | 'critical' | 'vpn_slow' | 'steady' | 'fast';

export interface NetworkHealthSnapshot {
  online: boolean;
  tier: NetworkTier;
  rttMs: number | null;
  uploadKbps: number | null;
  effectiveType: string | null;
  isConstrained: boolean;
  recommendedPagesPerChunk: number;
  recommendedMaxChunkChars: number;
  recommendedConcurrency: number;
  recommendedTimeoutMs: number;
  uploadBusy: boolean;
  lastCheckedAt: number;
}

export const NETWORK_HEALTH_EVENT = 'xmanga:network-health';

const PROBE_CACHE_MS = 18_000;
const PROBE_TIMEOUT_MS = 6_000;

let lastRttMs: number | null = null;
let emaUploadKbps: number | null = null;
let consecutiveFailures = 0;
let lastCheckedAt = 0;
let activeUploadBusy = false;
let probeInFlight: Promise<NetworkHealthSnapshot> | null = null;

function isMobileOrWebViewDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (/Android|iPhone|iPad|iPod|Mobile|; wv\)/i.test(navigator.userAgent)) return true;
  return typeof window !== 'undefined' && Boolean((window as Window & { Capacitor?: unknown }).Capacitor);
}

function getConnectionMeta(): {
  effectiveType: string | null;
  downlinkMbps: number | null;
  connRttMs: number | null;
  saveData: boolean;
} {
  if (typeof navigator === 'undefined') {
    return { effectiveType: null, downlinkMbps: null, connRttMs: null, saveData: false };
  }
  const conn = (navigator as Navigator & {
    connection?: {
      effectiveType?: string;
      downlink?: number;
      rtt?: number;
      saveData?: boolean;
    };
  }).connection;
  if (!conn) {
    return { effectiveType: null, downlinkMbps: null, connRttMs: null, saveData: false };
  }
  return {
    effectiveType: typeof conn.effectiveType === 'string' ? conn.effectiveType : null,
    downlinkMbps:
      typeof conn.downlink === 'number' && Number.isFinite(conn.downlink) ? conn.downlink : null,
    connRttMs: typeof conn.rtt === 'number' && Number.isFinite(conn.rtt) ? conn.rtt : null,
    saveData: Boolean(conn.saveData),
  };
}

function computeNetworkTier(): NetworkTier {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'offline';
  }

  const { effectiveType, downlinkMbps, connRttMs, saveData } = getConnectionMeta();
  const rtt = lastRttMs ?? connRttMs;
  const vpnSafe = isVpnSafeUploadMode();
  const mobile = isMobileOrWebViewDevice();

  if (
    consecutiveFailures >= 2 ||
    effectiveType === 'slow-2g' ||
    (rtt !== null && rtt >= 1400) ||
    (emaUploadKbps !== null && emaUploadKbps < 130)
  ) {
    return 'critical';
  }

  if (
    vpnSafe ||
    saveData ||
    effectiveType === '2g' ||
    effectiveType === '3g' ||
    (rtt !== null && rtt >= 480) ||
    (emaUploadKbps !== null && emaUploadKbps < 480) ||
    (downlinkMbps !== null && downlinkMbps > 0 && downlinkMbps < 1.2)
  ) {
    return 'vpn_slow';
  }

  if (
    mobile ||
    (rtt !== null && rtt >= 240) ||
    (emaUploadKbps !== null && emaUploadKbps < 1400) ||
    (downlinkMbps !== null && downlinkMbps > 0 && downlinkMbps < 4)
  ) {
    return 'steady';
  }

  return 'fast';
}

export function getCurrentNetworkHealth(): NetworkHealthSnapshot {
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const { effectiveType, connRttMs } = getConnectionMeta();
  const tier = computeNetworkTier();
  const rttMs = lastRttMs ?? connRttMs;
  const isConstrained = tier !== 'fast';

  let recommendedPagesPerChunk = 4;
  let recommendedMaxChunkChars = 720_000;
  let recommendedConcurrency = isMobileOrWebViewDevice() ? 1 : 2;
  let recommendedTimeoutMs = 55_000;

  if (tier === 'critical' || tier === 'offline') {
    recommendedPagesPerChunk = 1;
    recommendedMaxChunkChars = 320_000;
    recommendedConcurrency = 1;
    recommendedTimeoutMs = 75_000;
  } else if (tier === 'vpn_slow') {
    recommendedPagesPerChunk = 1;
    recommendedMaxChunkChars = 440_000;
    recommendedConcurrency = 1;
    recommendedTimeoutMs = 65_000;
  } else if (tier === 'steady') {
    recommendedPagesPerChunk = 2;
    recommendedMaxChunkChars = 560_000;
    recommendedConcurrency = 1;
    recommendedTimeoutMs = 55_000;
  }

  return {
    online,
    tier,
    rttMs,
    uploadKbps: emaUploadKbps !== null ? Math.round(emaUploadKbps) : null,
    effectiveType,
    isConstrained,
    recommendedPagesPerChunk,
    recommendedMaxChunkChars,
    recommendedConcurrency,
    recommendedTimeoutMs,
    uploadBusy: activeUploadBusy,
    lastCheckedAt,
  };
}

function emitNetworkHealth(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<NetworkHealthSnapshot>(NETWORK_HEALTH_EVENT, {
      detail: getCurrentNetworkHealth(),
    })
  );
}

export function subscribeNetworkHealth(
  listener: (snapshot: NetworkHealthSnapshot) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => listener(getCurrentNetworkHealth());
  window.addEventListener(NETWORK_HEALTH_EVENT, handler);
  window.addEventListener('online', handler);
  window.addEventListener('offline', handler);
  return () => {
    window.removeEventListener(NETWORK_HEALTH_EVENT, handler);
    window.removeEventListener('online', handler);
    window.removeEventListener('offline', handler);
  };
}

export function isChapterUploadBusy(): boolean {
  return activeUploadBusy;
}

export function setChapterUploadBusy(busy: boolean): void {
  activeUploadBusy = busy;
  emitNetworkHealth();
}

export function recordTransferSample(bytesSent: number, elapsedMs: number): NetworkHealthSnapshot {
  const safeMs = Math.max(40, elapsedMs);
  const sampleKbps = (Math.max(512, bytesSent) * 8) / (safeMs / 1000) / 1000;
  emaUploadKbps =
    emaUploadKbps === null ? sampleKbps : emaUploadKbps * 0.55 + sampleKbps * 0.45;
  // Also refine RTT estimate conservatively when chunk completes quickly or stalls
  const approxRtt = Math.min(2500, Math.max(60, Math.round(safeMs * 0.25)));
  lastRttMs = lastRttMs === null ? approxRtt : Math.round(lastRttMs * 0.65 + approxRtt * 0.35);
  consecutiveFailures = 0;
  lastCheckedAt = Date.now();
  emitNetworkHealth();
  return getCurrentNetworkHealth();
}

export function recordTransferFailure(): NetworkHealthSnapshot {
  consecutiveFailures = Math.min(5, consecutiveFailures + 1);
  if (lastRttMs === null || lastRttMs < 1100) {
    lastRttMs = 1200;
  }
  lastCheckedAt = Date.now();
  emitNetworkHealth();
  return getCurrentNetworkHealth();
}

export function computeTunnelBreatherMs(elapsedMs: number): number {
  const { tier } = getCurrentNetworkHealth();
  if (tier === 'critical') {
    return Math.min(750, Math.max(260, Math.round(elapsedMs * 0.25)));
  }
  if (tier === 'vpn_slow') {
    return Math.min(520, Math.max(150, Math.round(elapsedMs * 0.2)));
  }
  if (tier === 'steady') {
    return 85;
  }
  return 25;
}

/**
 * Lightweight, zero-quota active Firestore REST latency probe (against /test/connection).
 * Detects throttled VPN tunnels even when Android navigator.connection still reports 4G/Wi-Fi.
 */
export async function probeLiveNetworkHealth(force = false): Promise<NetworkHealthSnapshot> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    lastCheckedAt = Date.now();
    emitNetworkHealth();
    return getCurrentNetworkHealth();
  }

  if (!force && lastCheckedAt > 0 && Date.now() - lastCheckedAt < PROBE_CACHE_MS) {
    return getCurrentNetworkHealth();
  }

  if (probeInFlight) {
    return probeInFlight;
  }

  const run = async (): Promise<NetworkHealthSnapshot> => {
    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    const apiKey = firebaseConfig.apiKey;
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(databaseId)}/documents/test/connection?key=${encodeURIComponent(
      apiKey
    )}`;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = window.setTimeout(() => controller?.abort(), PROBE_TIMEOUT_MS);
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    try {
      await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller?.signal,
      });
      const elapsed = Math.max(
        20,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
      );
      lastRttMs = elapsed;
      consecutiveFailures = 0;
    } catch {
      consecutiveFailures = Math.min(4, consecutiveFailures + 1);
      lastRttMs = PROBE_TIMEOUT_MS;
    } finally {
      window.clearTimeout(timer);
      lastCheckedAt = Date.now();
      emitNetworkHealth();
    }

    return getCurrentNetworkHealth();
  };

  probeInFlight = run().finally(() => {
    probeInFlight = null;
  });
  return probeInFlight;
}
