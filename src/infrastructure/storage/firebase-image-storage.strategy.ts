import { randomUUID } from 'crypto';
import {
  getStorageBucket,
  isFirebaseAdminConfigured,
} from '@/infrastructure/firebase/firebase-admin';
import type {
  EngagementImageStorageStrategy,
  UploadEngagementImageInput,
  UploadedImage,
} from './types';

function extensionFromMime(contentType: string): string {
  if (contentType === 'image/png') return 'png';
  if (contentType === 'image/webp') return 'webp';
  if (contentType === 'image/gif') return 'gif';
  return 'jpg';
}

export class FirebaseImageStorageStrategy implements EngagementImageStorageStrategy {
  public async upload(input: UploadEngagementImageInput): Promise<UploadedImage> {
    if (!isFirebaseAdminConfigured() && process.env.FIREBASE_ADMIN_MOCK !== 'true') {
      throw new Error('Firebase Admin not configured for Storage uploads');
    }

    const objectPath = `${input.folder}/${randomUUID()}.${extensionFromMime(input.contentType)}`;

    if (process.env.FIREBASE_ADMIN_MOCK === 'true') {
      return {
        imageUrl: `https://storage.googleapis.com/mock-lanka-offers/${objectPath}`,
        path: objectPath,
        contentType: input.contentType,
      };
    }

    const bucket = getStorageBucket();
    const file = bucket.file(objectPath);
    await file.save(input.buffer, {
      contentType: input.contentType,
      resumable: false,
      metadata: {
        cacheControl: 'public, max-age=31536000',
        metadata: {
          originalName: input.originalName ?? '',
        },
      },
    });
    await file.makePublic().catch(() => {
      // Bucket may use uniform access; public URL still works with rules.
    });

    const imageUrl = `https://storage.googleapis.com/${bucket.name}/${objectPath}`;
    return { imageUrl, path: objectPath, contentType: input.contentType };
  }
}
