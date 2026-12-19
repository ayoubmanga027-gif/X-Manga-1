import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function createFirestoreInstance() {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isOfflineOrNetworkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    lower.includes('the client is offline') ||
    lower.includes('could not reach cloud firestore backend') ||
    lower.includes('network-request-failed') ||
    lower.includes('unavailable') ||
    lower.includes('deadline-exceeded')
  );
}

export function getReadableFirestoreError(error: unknown, lang: 'ar' | 'en' = 'ar'): string {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const suffix = code ? ` (${code})` : '';

  if (lang === 'en') {
    if (lower.includes('permission-denied') || lower.includes('insufficient permissions')) {
      return 'Permission denied or your account is currently restricted.';
    }
    if (lower.includes('unauthenticated')) {
      return 'Your session expired. Please sign in again with Google.';
    }
    if (lower.includes('resource-exhausted') || lower.includes('exceeds the maximum')) {
      return 'Upload size or daily Firestore quota exceeded. Try fewer/smaller pages.';
    }
    if (lower.includes('invalid-argument')) {
      return 'Invalid chapter data or oversized image payload.';
    }
    if (
      lower.includes('offline') ||
      lower.includes('network') ||
      lower.includes('unavailable') ||
      lower.includes('deadline-exceeded')
    ) {
      return 'Unable to reach database or request timed out. Check your connection and try again.';
    }
    if (lower.includes('not-found')) {
      return 'The requested item was not found in the database.';
    }
    return `Database request failed${suffix}. Please try again.`;
  }
  if (lower.includes('permission-denied') || lower.includes('insufficient permissions')) {
    return 'ليس لديك صلاحية تنفيذ هذه العملية أو تم تقييد الحساب (تأكد من تسجيل الدخول بحساب المالك).';
  }
  if (lower.includes('unauthenticated')) {
    return 'انتهت جلسة تسجيل الدخول. يرجى تسجيل الدخول بحساب Google مرة أخرى.';
  }
  if (lower.includes('resource-exhausted') || lower.includes('exceeds the maximum')) {
    return 'تجاوز حجم البيانات المسموح أو الحصة اليومية لقاعدة البيانات. حاول تقسيم الفصل أو تقليل حجم الصور.';
  }
  if (lower.includes('invalid-argument')) {
    return 'بيانات الفصل أو إحدى الصور غير صالحة للحفظ في قاعدة البيانات.';
  }
  if (
    lower.includes('offline') ||
    lower.includes('network') ||
    lower.includes('unavailable') ||
    lower.includes('deadline-exceeded')
  ) {
    return 'تعذر الاتصال بقاعدة البيانات أو انتهت مهلة الإرسال. تحقق من الشبكة وحاول مجدداً.';
  }
  if (lower.includes('not-found')) {
    return 'العنصر المطلوب غير موجود في قاعدة البيانات.';
  }
  return `حدث خطأ أثناء الاتصال بقاعدة البيانات${suffix}. يرجى المحاولة مرة أخرى.`;
}

export function reportFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  lang: 'ar' | 'en' = 'ar'
): string {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  return getReadableFirestoreError(error, lang);
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  reportFirestoreError(error, operationType, path);
  throw new Error(getReadableFirestoreError(error));
}

export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

void testConnection();
