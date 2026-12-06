import { Router, Request, Response } from 'express';
import multer from 'multer';
import { AppError } from '../middleware/error-handler';
import { merchantRepository, type MerchantStatus } from '@/infrastructure/db/merchant.repository';
import { uploadEngagementImage } from '@/application/engagement';
import { statsRepository } from '@/infrastructure/db/stats.repository';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const router = Router();

const STATUSES: MerchantStatus[] = ['DRAFT', 'ACTIVE', 'HIDDEN', 'MERGED'];

function routeId(param: string | string[]): string {
  return Array.isArray(param) ? param[0] : param;
}

/** Legacy aggregated overview from published offers (name-based). */
router.get('/merchant-overview', async (req: Request, res: Response) => {
  const limit = Math.min(parseInt(String(req.query.limit ?? '100'), 10) || 100, 500);
  const items = await statsRepository.getMerchants(limit);
  res.json({ items });
});

router.get('/merchants/unlinked', async (req: Request, res: Response) => {
  const limit = Math.min(parseInt(String(req.query.limit ?? '100'), 10) || 100, 500);
  const items = await merchantRepository.listUnlinked(limit);
  res.json({ items });
});

router.post('/merchants/seed', async (_req: Request, res: Response) => {
  const result = await merchantRepository.seedFromCatalogAndPublishedNames();
  res.status(201).json(result);
});

router.post('/merchants/link-offers', async (req: Request, res: Response) => {
  const dryRun = Boolean(req.body?.dryRun);
  const merchantId = typeof req.body?.merchantId === 'string' ? req.body.merchantId : null;
  const offerIds = Array.isArray(req.body?.offerIds) ? (req.body.offerIds as string[]) : null;

  if (merchantId && offerIds) {
    const linked = await merchantRepository.linkOfferIds(merchantId, offerIds);
    res.json({ linked, mode: 'explicit' });
    return;
  }

  const result = await merchantRepository.linkOffersByRules({ dryRun });
  res.json({ ...result, mode: 'rules', dryRun });
});

router.get('/merchants', async (req: Request, res: Response) => {
  const statusRaw = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
  const status = statusRaw && STATUSES.includes(statusRaw as MerchantStatus)
    ? (statusRaw as MerchantStatus)
    : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  const limit = Math.min(parseInt(String(req.query.limit ?? '100'), 10) || 100, 500);
  const offset = parseInt(String(req.query.offset ?? '0'), 10) || 0;
  const result = await merchantRepository.list({ status, q, limit, offset });
  res.json(result);
});

router.post('/merchants', async (req: Request, res: Response) => {
  const display_name = typeof req.body?.display_name === 'string' ? req.body.display_name : '';
  const status = typeof req.body?.status === 'string' ? req.body.status.toUpperCase() : 'DRAFT';
  if (!STATUSES.includes(status as MerchantStatus)) {
    throw new AppError(`status must be one of ${STATUSES.join(', ')}`, 400);
  }
  try {
    const created = await merchantRepository.create({
      display_name,
      status: status as MerchantStatus,
      slug: typeof req.body?.slug === 'string' ? req.body.slug : undefined,
    });
    res.status(201).json(created);
  } catch (err) {
    throw new AppError(err instanceof Error ? err.message : 'Create failed', 400);
  }
});

router.get('/merchants/:id', async (req: Request, res: Response) => {
  const row = await merchantRepository.getById(routeId(req.params.id));
  if (!row) throw new AppError('Merchant not found', 404);
  res.json(row);
});

router.patch('/merchants/:id', async (req: Request, res: Response) => {
  const patch: Record<string, unknown> = {};
  if (typeof req.body?.display_name === 'string') patch.display_name = req.body.display_name;
  if (typeof req.body?.slug === 'string') patch.slug = req.body.slug;
  if (typeof req.body?.status === 'string') {
    const status = req.body.status.toUpperCase();
    if (!STATUSES.includes(status as MerchantStatus)) {
      throw new AppError(`status must be one of ${STATUSES.join(', ')}`, 400);
    }
    patch.status = status;
  }
  if ('logo_url' in (req.body ?? {})) patch.logo_url = req.body.logo_url;
  if ('logo_storage_key' in (req.body ?? {})) patch.logo_storage_key = req.body.logo_storage_key;
  const updated = await merchantRepository.update(routeId(req.params.id), patch as any);
  if (!updated) throw new AppError('Merchant not found', 404);
  res.json(updated);
});

router.post(
  '/merchants/:id/logo',
  upload.single('image'),
  async (req: Request, res: Response) => {
    const id = routeId(req.params.id);
    const existing = await merchantRepository.getById(id);
    if (!existing) throw new AppError('Merchant not found', 404);
    if (!req.file) throw new AppError('image file is required (multipart field: image)', 400);
    try {
      const uploaded = await uploadEngagementImage({
        folder: 'merchants',
        buffer: req.file.buffer,
        contentType: req.file.mimetype,
        originalName: req.file.originalname,
      });
      const updated = await merchantRepository.update(id, {
        logo_url: uploaded.imageUrl,
        logo_storage_key: uploaded.path,
      });
      res.status(201).json({ ...uploaded, merchant: updated });
    } catch (err) {
      throw new AppError(err instanceof Error ? err.message : 'Upload failed', 400);
    }
  },
);

router.post('/merchants/:id/aliases', async (req: Request, res: Response) => {
  const alias = typeof req.body?.alias === 'string' ? req.body.alias : '';
  const sourceRaw = typeof req.body?.source === 'string' ? req.body.source.toUpperCase() : 'MANUAL';
  const source = ['CATALOG', 'SCRAPE', 'MANUAL', 'USER_CLAIM'].includes(sourceRaw)
    ? (sourceRaw as 'CATALOG' | 'SCRAPE' | 'MANUAL' | 'USER_CLAIM')
    : 'MANUAL';
  try {
    const row = await merchantRepository.addAlias(routeId(req.params.id), alias, source);
    res.status(201).json(row);
  } catch (err) {
    throw new AppError(err instanceof Error ? err.message : 'Alias failed', 400);
  }
});

router.delete('/merchants/:id/aliases/:aliasId', async (req: Request, res: Response) => {
  const ok = await merchantRepository.removeAlias(routeId(req.params.id), routeId(req.params.aliasId));
  if (!ok) throw new AppError('Alias not found', 404);
  res.status(204).send();
});

export { router as merchantRoutes };
