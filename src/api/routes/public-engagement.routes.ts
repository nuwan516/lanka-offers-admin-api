import { Router, Request, Response } from 'express';
import { consumerEngagementRepository } from '@/infrastructure/db/consumer-engagement.repository';
import {
  evaluateSubmitOfferPrompt,
  parseBannerPlacement,
  toPublicBanner,
} from '@/domain/consumer-engagement';

const router = Router();

const PUBLIC_CACHE = 'public, max-age=60, stale-while-revalidate=120';

/**
 * Unauthenticated, cache-friendly consumer endpoints.
 * Mutations are not exposed here — admin uses /api/banners and /api/submit-offer-prompt.
 */

router.get('/public/banners', async (req: Request, res: Response) => {
  const parsed = parseBannerPlacement(req.query.placement);
  if (!parsed.ok) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.message });
    return;
  }

  const banners = await consumerEngagementRepository.listActivePublicBanners(parsed.placement);
  res.setHeader('Cache-Control', PUBLIC_CACHE);
  res.json({
    items: banners.map(toPublicBanner),
    total: banners.length,
  });
});

router.get('/public/submit-offer-prompt', async (_req: Request, res: Response) => {
  const config = await consumerEngagementRepository.getSubmitOfferPromptConfig();
  const publishedCount = await consumerEngagementRepository.countPublishedUnexpiredOffers();
  const payload = evaluateSubmitOfferPrompt(config, publishedCount);
  res.setHeader('Cache-Control', PUBLIC_CACHE);
  res.json(payload);
});

export { router as publicEngagementRoutes };
