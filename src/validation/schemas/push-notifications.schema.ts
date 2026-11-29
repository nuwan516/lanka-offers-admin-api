import { z } from 'zod';
import {
  NOTIFICATION_AUDIENCE_TYPES,
  NOTIFICATION_STATUSES,
} from '@/domain/push-notifications';

const optionalTrimmed = z
  .union([z.string().trim(), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

const optionalUrl = z
  .union([z.string().trim().max(2000), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

const audienceValuesSchema = z.array(z.string().trim().min(1).max(64)).max(50);

export const CreatePushNotificationSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(4000),
    imageUrl: optionalUrl,
    deepLink: optionalTrimmed,
    audienceType: z.enum(NOTIFICATION_AUDIENCE_TYPES).optional().default('all'),
    audienceValues: audienceValuesSchema.optional().default([]),
    status: z.enum(['draft', 'scheduled']).optional().default('draft'),
    scheduledAt: z.string().datetime().nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.audienceType === 'all' && (data.audienceValues?.length ?? 0) > 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'audienceValues must be empty when audienceType is all',
        path: ['audienceValues'],
      });
    }
    if (data.audienceType !== 'all' && (data.audienceValues?.length ?? 0) === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'audienceValues required for banks/categories targeting',
        path: ['audienceValues'],
      });
    }
    if (data.status === 'scheduled' && !data.scheduledAt) {
      ctx.addIssue({
        code: 'custom',
        message: 'scheduledAt is required when status is scheduled',
        path: ['scheduledAt'],
      });
    }
  });

export type CreatePushNotificationInput = z.infer<typeof CreatePushNotificationSchema>;

const patchNullableString = z.preprocess(
  (v) => (v === '' ? null : v),
  z.union([z.string().trim(), z.null()]).optional()
);

const patchNullableUrl = z.preprocess(
  (v) => (v === '' ? null : v),
  z.union([z.string().trim().max(2000), z.null()]).optional()
);

export const UpdatePushNotificationSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    body: z.string().trim().min(1).max(4000).optional(),
    imageUrl: patchNullableUrl,
    deepLink: patchNullableString,
    audienceType: z.enum(NOTIFICATION_AUDIENCE_TYPES).optional(),
    audienceValues: audienceValuesSchema.optional(),
    status: z.enum(NOTIFICATION_STATUSES).optional(),
    scheduledAt: z.string().datetime().nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.audienceType === 'all' && data.audienceValues && data.audienceValues.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'audienceValues must be empty when audienceType is all',
        path: ['audienceValues'],
      });
    }
    if (
      data.audienceType &&
      data.audienceType !== 'all' &&
      data.audienceValues &&
      data.audienceValues.length === 0
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'audienceValues required for banks/categories targeting',
        path: ['audienceValues'],
      });
    }
  });

export type UpdatePushNotificationInput = z.infer<typeof UpdatePushNotificationSchema>;
