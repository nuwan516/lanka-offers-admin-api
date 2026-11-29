/**
 * Privacy-first push notifications: anonymous FCM tokens + topic targeting.
 * No user accounts. Location geo-targeting is intentionally unsupported.
 */

export const NOTIFICATION_AUDIENCE_TYPES = ['all', 'banks', 'categories'] as const;
export type NotificationAudienceType = (typeof NOTIFICATION_AUDIENCE_TYPES)[number];

export const NOTIFICATION_STATUSES = [
  'draft',
  'scheduled',
  'sending',
  'sent',
  'failed',
  'cancelled',
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export interface PushNotification {
  id: string;
  title: string;
  body: string;
  imageUrl: string | null;
  deepLink: string | null;
  audienceType: NotificationAudienceType;
  audienceValues: string[];
  status: NotificationStatus;
  scheduledAt: string | null;
  sentAt: string | null;
  fcmMessageId: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

/** FCM topic helpers — clients subscribe using the same naming. */
export function topicsForAudience(
  audienceType: NotificationAudienceType,
  audienceValues: string[]
): string[] {
  if (audienceType === 'all') return ['audience_all'];
  const prefix = audienceType === 'banks' ? 'bank_' : 'category_';
  return audienceValues.map((v) => `${prefix}${v.toLowerCase()}`);
}

export function canSendNotification(status: NotificationStatus): boolean {
  return status === 'draft' || status === 'scheduled' || status === 'failed';
}
