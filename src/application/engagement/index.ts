/**
 * Consumer engagement admin boundary (banners, submit-offer prompt, push notifications).
 * Public consumer reads belong on backend-api — not this admin plane.
 */
export { consumerEngagementRepository } from '@/infrastructure/db/consumer-engagement.repository';
export { pushNotificationsRepository } from '@/infrastructure/db/push-notifications.repository';
export { uploadEngagementImage } from '@/infrastructure/firebase/storage-upload.service';
