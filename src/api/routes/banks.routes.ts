import { Router, Request, Response } from 'express';
import multer from 'multer';
import { bankRepository } from '@/infrastructure/db/bank.repository';
import { merchantRepository } from '@/infrastructure/db/merchant.repository';
import { uploadEngagementImage } from '@/application/engagement';
import { AppError } from '../middleware/error-handler';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

function routeId(param: string | string[]): string {
  return Array.isArray(param) ? param[0] : param;
}

router.get('/banks', async (_req: Request, res: Response) => {
  const items = await bankRepository.getBanksOverview();
  res.json({ items });
});

/** Bank logo metadata (separate from scrape health overview). */
router.get('/bank-logos', async (_req: Request, res: Response) => {
  const items = await merchantRepository.listBanks();
  res.json({ items });
});

router.patch('/bank-logos/:code', async (req: Request, res: Response) => {
  const logo_url = req.body?.logo_url === undefined ? null : req.body.logo_url;
  const logo_storage_key =
    req.body?.logo_storage_key === undefined ? undefined : req.body.logo_storage_key;
  const updated = await merchantRepository.updateBankLogo(routeId(req.params.code), {
    logo_url,
    logo_storage_key,
  });
  if (!updated) throw new AppError('Bank not found', 404);
  res.json(updated);
});

router.post(
  '/bank-logos/:code/logo',
  upload.single('image'),
  async (req: Request, res: Response) => {
    if (!req.file) throw new AppError('image file is required (multipart field: image)', 400);
    try {
      const uploaded = await uploadEngagementImage({
        folder: 'banks',
        buffer: req.file.buffer,
        contentType: req.file.mimetype,
        originalName: req.file.originalname,
      });
      const updated = await merchantRepository.updateBankLogo(routeId(req.params.code), {
        logo_url: uploaded.imageUrl,
        logo_storage_key: uploaded.path,
      });
      if (!updated) throw new AppError('Bank not found', 404);
      res.status(201).json({ ...uploaded, bank: updated });
    } catch (err) {
      throw new AppError(err instanceof Error ? err.message : 'Upload failed', 400);
    }
  },
);

export const bankRoutes = router;
