/**
 * Firebase Admin SDK bootstrap for Storage uploads + FCM sends.
 * Credentials via GOOGLE_APPLICATION_CREDENTIALS path or FIREBASE_SERVICE_ACCOUNT_JSON.
 */

import {
  applicationDefault,
  cert,
  deleteApp,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import type { Bucket } from '@google-cloud/storage';

export function isFirebaseAdminConfigured(): boolean {
  // Project ID alone is not enough — FCM needs a service account credential.
  // (Neon Object Storage is separate; do not require Firebase Storage.)
  return Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
  );
}

function ensureApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;

  const projectId = process.env.FIREBASE_PROJECT_ID ?? 'lanka-offers';
  const json = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const storageBucket = process.env.FIREBASE_STORAGE_BUCKET ?? `${projectId}.appspot.com`;

  if (json) {
    return initializeApp({
      credential: cert(JSON.parse(json) as ServiceAccount),
      projectId,
      storageBucket,
    });
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return initializeApp({
      credential: applicationDefault(),
      projectId,
      storageBucket,
    });
  }
  if (process.env.NODE_ENV !== 'production' && process.env.FIREBASE_ADMIN_MOCK === 'true') {
    return initializeApp({ projectId, storageBucket });
  }
  throw new Error(
    'Firebase Admin not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS.'
  );
}

export function getFirebaseAdmin(): App {
  return ensureApp();
}

export function getMessagingClient(): Messaging {
  return getMessaging(ensureApp());
}

export function getStorageBucket(): Bucket {
  return getStorage(ensureApp()).bucket();
}

/** Reset for unit tests. */
export async function resetFirebaseAdminForTests(): Promise<void> {
  await Promise.all(getApps().map((app) => deleteApp(app)));
}
