import { randomUUID } from 'crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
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

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

export class NeonImageStorageStrategy implements EngagementImageStorageStrategy {
  private readonly client: S3Client;
  private readonly publicBaseUrl: string;
  private readonly bannersBucket: string;
  private readonly notificationsBucket: string;

  constructor() {
    const endpoint = requiredEnv('NEON_STORAGE_ENDPOINT');
    const region = process.env.NEON_STORAGE_REGION ?? 'ap-southeast-1';
    const accessKeyId = requiredEnv('NEON_STORAGE_ACCESS_KEY_ID');
    const secretAccessKey = requiredEnv('NEON_STORAGE_SECRET_ACCESS_KEY');

    this.client = new S3Client({
      region,
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });

    this.publicBaseUrl = trimTrailingSlashes(
      process.env.NEON_STORAGE_PUBLIC_BASE_URL ?? endpoint
    );
    this.bannersBucket = requiredEnv('NEON_STORAGE_BUCKET_BANNERS');
    this.notificationsBucket = requiredEnv('NEON_STORAGE_BUCKET_NOTIFICATIONS');
  }

  public async upload(input: UploadEngagementImageInput): Promise<UploadedImage> {
    const objectKey = `${input.folder}/${randomUUID()}.${extensionFromMime(input.contentType)}`;
    const bucket =
      input.folder === 'notifications' ? this.notificationsBucket : this.bannersBucket;

    await this.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        Body: input.buffer,
        ContentType: input.contentType,
        CacheControl: 'public, max-age=31536000',
        Metadata: {
          originalName: input.originalName ?? '',
        },
      })
    );

    const imageUrl = `${this.publicBaseUrl}/${bucket}/${objectKey}`;
    return { imageUrl, path: objectKey, contentType: input.contentType };
  }
}
