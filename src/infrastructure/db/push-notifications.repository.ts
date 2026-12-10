import { pool } from './db-client';
import type {
  NotificationAudienceType,
  NotificationStatus,
  PushNotification,
} from '@/domain/push-notifications';
import type {
  CreatePushNotificationInput,
  UpdatePushNotificationInput,
} from '@/validation/schemas/push-notifications.schema';

interface NotificationRow {
  id: string;
  title: string;
  body: string;
  image_url: string | null;
  deep_link: string | null;
  audience_type: NotificationAudienceType;
  audience_values: string[];
  status: NotificationStatus;
  scheduled_at: Date | string | null;
  sent_at: Date | string | null;
  fcm_message_id: string | null;
  error_message: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return new Date(value).toISOString();
}

function mapNotification(row: NotificationRow): PushNotification {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    imageUrl: row.image_url,
    deepLink: row.deep_link,
    audienceType: row.audience_type,
    audienceValues: row.audience_values ?? [],
    status: row.status,
    scheduledAt: toIso(row.scheduled_at),
    sentAt: toIso(row.sent_at),
    fcmMessageId: row.fcm_message_id,
    errorMessage: row.error_message,
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

export class PushNotificationsRepository {
  public async list(filters?: {
    status?: NotificationStatus;
    limit?: number;
  }): Promise<PushNotification[]> {
    const limit = Math.min(Math.max(filters?.limit ?? 100, 1), 500);
    const result = await pool.query<NotificationRow>(
      `SELECT *
       FROM push_notifications
       WHERE ($1::TEXT IS NULL OR status = $1)
       ORDER BY created_at DESC
       LIMIT $2`,
      [filters?.status ?? null, limit]
    );
    return result.rows.map(mapNotification);
  }

  public async getById(id: string): Promise<PushNotification | null> {
    const result = await pool.query<NotificationRow>(
      `SELECT * FROM push_notifications WHERE id = $1`,
      [id]
    );
    return result.rows[0] ? mapNotification(result.rows[0]) : null;
  }

  public async create(input: CreatePushNotificationInput): Promise<PushNotification> {
    const result = await pool.query<NotificationRow>(
      `INSERT INTO push_notifications (
         title, body, image_url, deep_link, audience_type, audience_values,
         status, scheduled_at
       ) VALUES ($1,$2,$3,$4,$5,$6::TEXT[],$7,$8)
       RETURNING *`,
      [
        input.title,
        input.body,
        input.imageUrl ?? null,
        input.deepLink ?? null,
        input.audienceType,
        input.audienceValues ?? [],
        input.status,
        input.scheduledAt ?? null,
      ]
    );
    return mapNotification(result.rows[0]);
  }

  public async update(
    id: string,
    input: UpdatePushNotificationInput
  ): Promise<PushNotification | null> {
    const existing = await this.getById(id);
    if (!existing) return null;

    const next = {
      title: input.title ?? existing.title,
      body: input.body ?? existing.body,
      imageUrl: input.imageUrl !== undefined ? input.imageUrl : existing.imageUrl,
      deepLink: input.deepLink !== undefined ? input.deepLink : existing.deepLink,
      audienceType: input.audienceType ?? existing.audienceType,
      audienceValues: input.audienceValues ?? existing.audienceValues,
      status: input.status ?? existing.status,
      scheduledAt: input.scheduledAt !== undefined ? input.scheduledAt : existing.scheduledAt,
    };

    const result = await pool.query<NotificationRow>(
      `UPDATE push_notifications SET
         title = $2,
         body = $3,
         image_url = $4,
         deep_link = $5,
         audience_type = $6,
         audience_values = $7::TEXT[],
         status = $8,
         scheduled_at = $9,
         updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        next.title,
        next.body,
        next.imageUrl,
        next.deepLink,
        next.audienceType,
        next.audienceValues,
        next.status,
        next.scheduledAt,
      ]
    );
    return result.rows[0] ? mapNotification(result.rows[0]) : null;
  }

  public async delete(id: string): Promise<boolean> {
    const result = await pool.query(`DELETE FROM push_notifications WHERE id = $1`, [id]);
    return (result.rowCount ?? 0) > 0;
  }

  public async markSending(id: string): Promise<PushNotification | null> {
    const result = await pool.query<NotificationRow>(
      `UPDATE push_notifications SET
         status = 'sending',
         error_message = NULL,
         updated_at = NOW()
       WHERE id = $1
         AND status IN ('draft', 'scheduled', 'failed')
       RETURNING *`,
      [id]
    );
    return result.rows[0] ? mapNotification(result.rows[0]) : null;
  }

  public async markSent(
    id: string,
    fcmMessageId: string | null
  ): Promise<PushNotification | null> {
    const result = await pool.query<NotificationRow>(
      `UPDATE push_notifications SET
         status = 'sent',
         sent_at = NOW(),
         fcm_message_id = $2,
         error_message = NULL,
         updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, fcmMessageId]
    );
    return result.rows[0] ? mapNotification(result.rows[0]) : null;
  }

  public async markFailed(
    id: string,
    errorMessage: string
  ): Promise<PushNotification | null> {
    const result = await pool.query<NotificationRow>(
      `UPDATE push_notifications SET
         status = 'failed',
         error_message = $2,
         updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, errorMessage.slice(0, 2000)]
    );
    return result.rows[0] ? mapNotification(result.rows[0]) : null;
  }

  public async listDueScheduled(now = new Date()): Promise<PushNotification[]> {
    const result = await pool.query<NotificationRow>(
      `SELECT *
       FROM push_notifications
       WHERE status = 'scheduled'
         AND scheduled_at IS NOT NULL
         AND scheduled_at <= $1
       ORDER BY scheduled_at ASC
       LIMIT 20`,
      [now.toISOString()]
    );
    return result.rows.map(mapNotification);
  }

  /** Tokens matching audience topics (optionally filtered by platform). */
  public async listTokensForAudience(
    audienceType: NotificationAudienceType,
    audienceValues: string[],
    platform?: 'web' | 'android' | 'ios'
  ): Promise<string[]> {
    if (audienceType === 'all') {
      const result = platform
        ? await pool.query<{ fcm_token: string }>(
            `SELECT fcm_token FROM device_tokens WHERE platform = $1 ORDER BY last_seen_at DESC LIMIT 500`,
            [platform]
          )
        : await pool.query<{ fcm_token: string }>(
            `SELECT fcm_token FROM device_tokens ORDER BY last_seen_at DESC LIMIT 500`
          );
      return result.rows.map((r) => r.fcm_token);
    }
    const prefix = audienceType === 'banks' ? 'bank_' : 'category_';
    const topics = audienceValues.map((v) => `${prefix}${v.toLowerCase()}`);
    if (topics.length === 0) return [];
    const result = platform
      ? await pool.query<{ fcm_token: string }>(
          `SELECT fcm_token
           FROM device_tokens
           WHERE platform = $2 AND topics && $1::TEXT[]
           ORDER BY last_seen_at DESC
           LIMIT 500`,
          [topics, platform]
        )
      : await pool.query<{ fcm_token: string }>(
          `SELECT fcm_token
           FROM device_tokens
           WHERE topics && $1::TEXT[]
           ORDER BY last_seen_at DESC
           LIMIT 500`,
          [topics]
        );
    return result.rows.map((r) => r.fcm_token);
  }

  /** Remove stale/unregistered FCM tokens reported by Firebase. */
  public async deleteTokens(tokens: string[]): Promise<number> {
    if (tokens.length === 0) return 0;
    const result = await pool.query(
      `DELETE FROM device_tokens WHERE fcm_token = ANY($1::TEXT[])`,
      [tokens]
    );
    return result.rowCount ?? 0;
  }
}

export const pushNotificationsRepository = new PushNotificationsRepository();
