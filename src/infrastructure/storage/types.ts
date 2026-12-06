export type EngagementImageFolder = 'banners' | 'notifications' | 'merchants' | 'banks';

export interface UploadedImage {
  imageUrl: string;
  path: string;
  contentType: string;
}

export interface UploadEngagementImageInput {
  folder: EngagementImageFolder;
  buffer: Buffer;
  contentType: string;
  originalName?: string;
}

export interface EngagementImageStorageStrategy {
  upload(input: UploadEngagementImageInput): Promise<UploadedImage>;
}
