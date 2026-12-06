import type { Express } from 'express';
import { healthRoutes } from './routes/health.routes';
import { offerRoutes } from './routes/offers.routes';
import { duplicateRoutes } from './routes/duplicates.routes';
import { syncRoutes } from './routes/sync.routes';
import { runRoutes } from './routes/runs.routes';
import { validationRoutes } from './routes/validation.routes';
import { bankRoutes } from './routes/banks.routes';
import { bankParserRulesRoutes } from './routes/bank-parser-rules.routes';
import { goldenCasesRoutes } from './routes/golden-cases.routes';
import { scraperRoutes } from './routes/scraper.routes';
import { geoRoutes } from './routes/geo.routes';
import scheduleRoutes from './routes/schedule.routes';
import { bannerRoutes } from './routes/banners.routes';
import { submitOfferPromptRoutes } from './routes/submit-offer-prompt.routes';
import { siteEffectsRoutes } from './routes/site-effects.routes';
import { notificationRoutes } from './routes/notifications.routes';
import { merchantRoutes } from './routes/merchants.routes';

export function registerAdminRoutes(app: Express): void {
  app.use('/api', healthRoutes);
  app.use('/api', merchantRoutes);
  app.use('/api', offerRoutes);
  app.use('/api', duplicateRoutes);
  app.use('/api', syncRoutes);
  app.use('/api', runRoutes);
  app.use('/api', validationRoutes);
  app.use('/api', bankRoutes);
  app.use('/api', bankParserRulesRoutes);
  app.use('/api', goldenCasesRoutes);
  app.use('/api', scraperRoutes);
  app.use('/api', geoRoutes);
  app.use('/api', scheduleRoutes);
  app.use('/api', bannerRoutes);
  app.use('/api', submitOfferPromptRoutes);
  app.use('/api', siteEffectsRoutes);
  app.use('/api', notificationRoutes);
}
