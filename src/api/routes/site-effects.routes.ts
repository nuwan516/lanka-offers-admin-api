import { Router, Request, Response } from 'express';
import { siteEffectsRepository } from '@/application/engagement';
import { evaluateSiteEffect } from '@/domain/site-effects';
import { UpdateSiteEffectsSchema } from '@/validation/schemas/site-effects.schema';

const router = Router();

/** Admin: read site effects config + live evaluated show flag. */
router.get('/site-effects', async (_req: Request, res: Response) => {
  const config = await siteEffectsRepository.getConfig();
  const publicView = evaluateSiteEffect(config);
  res.json({ ...config, show: publicView.show });
});

/** Admin: update site effects config. */
router.patch('/site-effects', async (req: Request, res: Response) => {
  const parsed = UpdateSiteEffectsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No fields to update' });
    return;
  }
  const config = await siteEffectsRepository.updateConfig(parsed.data);
  const publicView = evaluateSiteEffect(config);
  res.json({ ...config, show: publicView.show });
});

export { router as siteEffectsRoutes };
