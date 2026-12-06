import { FirebaseImageStorageStrategy } from './firebase-image-storage.strategy';
import { NeonImageStorageStrategy } from './neon-image-storage.strategy';
import type { EngagementImageStorageStrategy } from './types';

type Backend = 'firebase' | 'neon';

function configuredBackend(): Backend {
  // Default Neon — Firebase Storage is paid; FCM still uses Firebase separately.
  const raw = (process.env.ENGAGEMENT_IMAGE_STORAGE_BACKEND ?? 'neon').trim().toLowerCase();
  if (raw === 'firebase' || raw === 'neon') return raw;
  throw new Error(
    `Invalid ENGAGEMENT_IMAGE_STORAGE_BACKEND="${raw}". Allowed: firebase | neon`
  );
}

let singleton: EngagementImageStorageStrategy | null = null;

export function getEngagementImageStorageStrategy(): EngagementImageStorageStrategy {
  if (singleton) return singleton;
  const backend = configuredBackend();
  singleton =
    backend === 'neon'
      ? new NeonImageStorageStrategy()
      : new FirebaseImageStorageStrategy();
  return singleton;
}
