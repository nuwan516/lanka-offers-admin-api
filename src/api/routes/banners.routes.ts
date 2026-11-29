import { Router, Request, Response } from 'express';
import multer from 'multer';
import { consumerEngagementRepository } from '@/infrastructure/db/consumer-engagement.repository';
import { parseBannerPlacement } from '@/domain/consumer-engagement';
import {
  CreateBannerSchema,
  UpdateBannerSchema,
} from '@/validation/schemas/consumer-engagement.schema';
import { uploadEngagementImage } from '@/infrastructure/firebase/storage-upload.service';
import { AppError } from '../middleware/error-handler';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

function placementFromQuery(raw: unknown) {
  const parsed = parseBannerPlacement(raw);
  if (!parsed.ok) throw new AppError(parsed.message, 400);
  return parsed.placement;
}

function routeId(param: string | string[]): string {
  return Array.isArray(param) ? param[0] : param;
}

/** Admin: list all banners (include inactive by default). */
router.get('/banners', async (req: Request, res: Response) => {
  const placement = placementFromQuery(req.query.placement);
  const includeInactive = req.query.includeInactive !== 'false';
  const items = await consumerEngagementRepository.listBanners({ placement, includeInactive });
  res.json({ total: items.length, items });
});

router.post('/banners', async (req: Request, res: Response) => {
  const parsed = CreateBannerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  const created = await consumerEngagementRepository.createBanner(parsed.data);
  res.status(201).json(created);
});

router.patch('/banners/:id', async (req: Request, res: Response) => {
  const parsed = UpdateBannerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No fields to update' });
    return;
  }
  const updated = await consumerEngagementRepository.updateBanner(routeId(req.params.id), parsed.data);
  if (!updated) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Banner not found' });
    return;
  }
  res.json(updated);
});

router.delete('/banners/:id', async (req: Request, res: Response) => {
  const deleted = await consumerEngagementRepository.deleteBanner(routeId(req.params.id));
  if (!deleted) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Banner not found' });
    return;
  }
  res.status(204).send();
});

router.post(
  '/banners/upload-image',
  upload.single('image'),
  async (req: Request, res: Response) => {
    if (!req.file) {
      throw new AppError('image file is required (multipart field: image)', 400);
    }
    try {
      const uploaded = await uploadEngagementImage({
        folder: 'banners',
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

export { router as bannerRoutes };
