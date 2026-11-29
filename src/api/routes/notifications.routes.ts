import { Router, Request, Response } from 'express';
import multer from 'multer';
import { pushNotificationsRepository } from '@/infrastructure/db/push-notifications.repository';
import {
  CreatePushNotificationSchema,
  UpdatePushNotificationSchema,
} from '@/validation/schemas/push-notifications.schema';
import { canSendNotification, type NotificationStatus } from '@/domain/push-notifications';
import { sendPushNotification } from '@/infrastructure/firebase/fcm-send.service';
import { uploadEngagementImage } from '@/infrastructure/firebase/storage-upload.service';
import { AppError } from '../middleware/error-handler';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

function routeId(param: string | string[]): string {
  return Array.isArray(param) ? param[0] : param;
}

router.get('/notifications', async (req: Request, res: Response) => {
  const status =
    typeof req.query.status === 'string' ? (req.query.status as NotificationStatus) : undefined;
  const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : undefined;
  const items = await pushNotificationsRepository.list({
    status,
    limit: Number.isFinite(limit) ? limit : undefined,
  });
  res.json({ total: items.length, items });
});

router.post('/notifications', async (req: Request, res: Response) => {
  const parsed = CreatePushNotificationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const created = await pushNotificationsRepository.create(parsed.data);
  res.status(201).json(created);
});

/** Static path before /:id so "upload-image" is not captured as an id. */
router.post(
  '/notifications/upload-image',
  upload.single('image'),
  async (req: Request, res: Response) => {
    if (!req.file) {
      throw new AppError('image file is required (multipart field: image)', 400);
    }
    try {
      const uploaded = await uploadEngagementImage({
        folder: 'notifications',
        buffer: req.file.buffer,
        contentType: req.file.mimetype,
        originalName: req.file.originalname,
      });
      res.status(201).json(uploaded);
    } catch (err) {
      throw new AppError(err instanceof Error ? err.message : 'Upload failed', 400);
    }
  }
);

router.get('/notifications/:id', async (req: Request, res: Response) => {
  const item = await pushNotificationsRepository.getById(routeId(req.params.id));
  if (!item) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Notification not found' });
    return;
  }
  res.json(item);
});

router.patch('/notifications/:id', async (req: Request, res: Response) => {
  const parsed = UpdatePushNotificationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No fields to update' });
    return;
  }
  const updated = await pushNotificationsRepository.update(routeId(req.params.id), parsed.data);
  if (!updated) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Notification not found' });
    return;
  }
  res.json(updated);
});

router.delete('/notifications/:id', async (req: Request, res: Response) => {
  const deleted = await pushNotificationsRepository.delete(routeId(req.params.id));
  if (!deleted) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Notification not found' });
    return;
  }
  res.status(204).send();
});

router.post('/notifications/:id/send', async (req: Request, res: Response) => {
  const id = routeId(req.params.id);
  const existing = await pushNotificationsRepository.getById(id);
  if (!existing) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Notification not found' });
    return;
  }
  if (!canSendNotification(existing.status)) {
    res.status(409).json({
      error: 'INVALID_STATUS',
      message: `Cannot send notification in status ${existing.status}`,
    });
    return;
  }

  const locked = await pushNotificationsRepository.markSending(id);
  if (!locked) {
    res.status(409).json({ error: 'CONFLICT', message: 'Notification could not be locked for send' });
    return;
  }

  const result = await sendPushNotification(locked);
  if (result.success) {
    const sent = await pushNotificationsRepository.markSent(id, result.messageId);
    res.json({ ...sent, tokenCount: result.tokenCount });
    return;
  }

  const failed = await pushNotificationsRepository.markFailed(
    id,
    result.errorMessage ?? 'FCM send failed'
  );
  res.status(502).json({
    error: 'FCM_SEND_FAILED',
    message: result.errorMessage,
    notification: failed,
  });
});

export { router as notificationRoutes };
