import { Router, Request, Response } from 'express';
import { consumerEngagementRepository } from '@/infrastructure/db/consumer-engagement.repository';
import { UpdateSubmitOfferPromptSchema } from '@/validation/schemas/consumer-engagement.schema';

const router = Router();

/** Admin: read submit-offer prompt config. */
router.get('/submit-offer-prompt', async (_req: Request, res: Response) => {
  const config = await consumerEngagementRepository.getSubmitOfferPromptConfig();
  const publishedCount = await consumerEngagementRepository.countPublishedUnexpiredOffers();
  res.json({ ...config, publishedOfferCount: publishedCount });
});

/** Admin: update submit-offer prompt config (mutations guarded by network middleware). */
router.patch('/submit-offer-prompt', async (req: Request, res: Response) => {
  const parsed = UpdateSubmitOfferPromptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    return;
  }
  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No fields to update' });
    return;
  }
  const config = await consumerEngagementRepository.updateSubmitOfferPromptConfig(parsed.data);
  const publishedCount = await consumerEngagementRepository.countPublishedUnexpiredOffers();
  res.json({ ...config, publishedOfferCount: publishedCount });
});

export { router as submitOfferPromptRoutes };
