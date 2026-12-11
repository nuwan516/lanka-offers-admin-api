import type { PushNotification } from '@/domain/push-notifications';
import { topicsForAudience } from '@/domain/push-notifications';
import { getMessagingClient, isFirebaseAdminConfigured } from './firebase-admin';
import { pushNotificationsRepository } from '@/infrastructure/db/push-notifications.repository';

export interface FcmSendResult {
  success: boolean;
  messageId: string | null;
  errorMessage: string | null;
  tokenCount: number;
}

function extractOfferId(deepLink: string | null): string {
  if (!deepLink) return '';
  const match = deepLink.match(/^\/offers?\/([^/?#]+)/i);
  return match ? match[1] : '';
}

function buildWebPushConfig(notification: PushNotification, data: Record<string, string>) {
  const siteBase = (process.env.PUBLIC_WEB_URL || 'https://lankaoffers.lk').replace(/\/$/, '');
  const link = notification.deepLink
    ? notification.deepLink.startsWith('http')
      ? notification.deepLink
      : `${siteBase}${notification.deepLink.startsWith('/') ? '' : '/'}${notification.deepLink}`
    : siteBase;

  return {
    headers: {
      Urgency: 'high',
      ...(notification.imageUrl ? { image: notification.imageUrl } : {}),
    },
    notification: {
      title: notification.title,
      body: notification.body,
      icon: '/logo.svg',
      badge: '/logo.svg',
      ...(notification.imageUrl ? { image: notification.imageUrl } : {}),
      data,
    },
    fcmOptions: { link },
  };
}

/**
 * Send a push notification via FCM topics (preferred) with token multicast fallback.
 */
export async function sendPushNotification(notification: PushNotification): Promise<FcmSendResult> {
  const topics = topicsForAudience(notification.audienceType, notification.audienceValues);
  const offerId = extractOfferId(notification.deepLink);
  const data: Record<string, string> = {
    notificationId: notification.id,
    deepLink: notification.deepLink ?? '',
    ...(offerId ? { offerId } : {}),
    ...(notification.imageUrl ? { imageUrl: notification.imageUrl } : {}),
  };

  if (process.env.FIREBASE_ADMIN_MOCK === 'true' || !isFirebaseAdminConfigured()) {
    if (process.env.FIREBASE_ADMIN_MOCK === 'true') {
      return {
        success: true,
        messageId: `mock-${notification.id}`,
        errorMessage: null,
        tokenCount: 0,
      };
    }
    return {
      success: false,
      messageId: null,
      errorMessage:
        'Firebase Admin not configured for FCM. Set GOOGLE_APPLICATION_CREDENTIALS (path to service-account JSON) or FIREBASE_SERVICE_ACCOUNT_JSON in admin/api/.env. Image uploads use Neon Storage separately — FCM still needs a free Firebase service account.',
      tokenCount: 0,
    };
  }

  const messaging = getMessagingClient();
  const androidConfig = {
    priority: 'high' as const,
    notification: {
      channelId: 'lanka_offers_default',
      clickAction: 'FLUTTER_NOTIFICATION_CLICK',
      ...(notification.imageUrl ? { imageUrl: notification.imageUrl } : {}),
    },
  };
  const apnsConfig = {
    payload: {
      aps: {
        'mutable-content': 1,
        sound: 'default',
      },
    },
    ...(notification.imageUrl ? { fcmOptions: { imageUrl: notification.imageUrl } } : {}),
  };
  const webpushConfig = buildWebPushConfig(notification, data);

  try {
    // Topic send: one message per topic (banks/categories may have multiple).
    const messageIds: string[] = [];
    for (const topic of topics) {
      const messageId = await messaging.send({
        topic,
        notification: {
          title: notification.title,
          body: notification.body,
          ...(notification.imageUrl ? { imageUrl: notification.imageUrl } : {}),
        },
        data,
        android: androidConfig,
        apns: apnsConfig,
        webpush: webpushConfig,
      });
      messageIds.push(messageId);
    }

    // Multicast only to web tokens (Android/iOS already subscribe to FCM topics on device,
    // so multicasting to mobile tokens as well caused duplicate delivery).
    const webTokens = await pushNotificationsRepository.listTokensForAudience(
      notification.audienceType,
      notification.audienceValues,
      'web'
    );
    const invalidTokens: string[] = [];
    if (webTokens.length > 0) {
      const chunkSize = 500;
      for (let i = 0; i < webTokens.length; i += chunkSize) {
        const chunk = webTokens.slice(i, i + chunkSize);
        const batchRes = await messaging.sendEachForMulticast({
          tokens: chunk,
          notification: {
            title: notification.title,
            body: notification.body,
            ...(notification.imageUrl ? { imageUrl: notification.imageUrl } : {}),
          },
          data,
          webpush: webpushConfig,
        });
        batchRes.responses.forEach((resp, idx) => {
          if (!resp.success) {
            const code = resp.error?.code;
            if (
              code === 'messaging/registration-token-not-registered' ||
              code === 'messaging/invalid-registration-token'
            ) {
              invalidTokens.push(chunk[idx]);
            }
          }
        });
      }
      if (invalidTokens.length > 0) {
        await pushNotificationsRepository.deleteTokens(invalidTokens).catch(() => null);
      }
    }

    return {
      success: true,
      messageId: messageIds.join(',') || null,
      errorMessage: null,
      tokenCount: webTokens.length - invalidTokens.length,
    };
  } catch (err) {
    return {
      success: false,
      messageId: null,
      errorMessage: err instanceof Error ? err.message : String(err),
      tokenCount: 0,
    };
  }
}
