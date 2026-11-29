import { getEngagementImageStorageStrategy } from '@/infrastructure/storage/image-storage.factory';
import type { EngagementImageFolder, UploadedImage } from '@/infrastructure/storage/types';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_BYTES = 5 * 1024 * 1024;

export async function uploadEngagementImage(options: {
  folder: EngagementImageFolder;
  buffer: Buffer;
  contentType: string;
  originalName?: string;
}): Promise<UploadedImage> {
  if (!ALLOWED_MIME.has(options.contentType)) {
    throw new Error(`Unsupported image type: ${options.contentType}`);
  }
  if (options.buffer.length === 0 || options.buffer.length > MAX_BYTES) {
    throw new Error(`Image must be between 1 byte and ${MAX_BYTES} bytes`);
  }
  return getEngagementImageStorageStrategy().upload(options);
}
