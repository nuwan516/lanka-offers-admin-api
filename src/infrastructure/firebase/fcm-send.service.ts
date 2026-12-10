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

/**
 * Send a push notification via FCM topics (preferred) with token multicast fallback.
 */
export async function sendPushNotification(notification: PushNotification): Promise<FcmSendResult> {
  const topics = topicsForAudience(notification.audienceType, notification.audienceValues);
  const data: Record<string, string> = {
    notificationId: notification.id,
    deepLink: notification.deepLink ?? '',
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
        webpush: notification.imageUrl
          ? { headers: { image: notification.imageUrl } }
          : undefined,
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
