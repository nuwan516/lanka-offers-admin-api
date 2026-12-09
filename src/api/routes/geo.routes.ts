import { Router, Request, Response } from 'express';
import { geoRepository } from '@/infrastructure/db/geo.repository';

const router = Router();

router.get('/geo/nearby', async (req: Request, res: Response) => {
  const { lat, lng, radius, bank, category, search, limit, offset } = req.query as Record<string, string | undefined>;

  const latNum = lat ? parseFloat(lat) : NaN;
  const lngNum = lng ? parseFloat(lng) : NaN;

  if (isNaN(latNum) || isNaN(lngNum) || latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
    res.status(400).json({ error: 'Valid lat (-90 to 90) and lng (-180 to 180) query parameters are required' });
    return;
  }

  const result = await geoRepository.findNearbyOffers({
    lat: latNum,
    lng: lngNum,
    radiusKm: radius ? parseFloat(radius) : undefined,
    bank,
    category,
    search,
    limit: limit ? parseInt(limit, 10) : undefined,
    offset: offset ? parseInt(offset, 10) : undefined,
  });

  res.json(result);
});

router.get('/geo/stats', async (_req: Request, res: Response) => {
  const stats = await geoRepository.getGeoStats();
  res.json(stats);
});

router.post('/geo/backfill', async (_req: Request, res: Response) => {
  const backfilledCount = await geoRepository.backfillGeometries();
  res.json({
    message: `PostGIS geometry backfill completed (${backfilledCount} offer(s) updated)`,
    count: backfilledCount,
    updated: backfilledCount,
  });
});

router.get('/geo/branches', async (req: Request, res: Response) => {
  const { bank, search, limit, offset } = req.query as Record<string, string | undefined>;
  const result = await geoRepository.listBranches({
    bank,
    search,
    limit: limit ? parseInt(limit, 10) : undefined,
    offset: offset ? parseInt(offset, 10) : undefined,
  });
  res.json(result);
});

const VALID_SCOPES = new Set([
  'ONLINE',
  'NATIONWIDE',
  'SELECTED_OUTLETS',
  'DISTRICT_REGION',
  'EXPLICIT_BRANCH',
  'MULTIPLE_BRANCHES',
  'UNRESOLVED',
]);

router.patch('/geo/offers/:id/scope', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as {
    locationScope?: string;
    merchantLocation?: string | null;
    lat?: number | null;
    lng?: number | null;
    branchName?: string | null;
    branchAddress?: string | null;
    clearPins?: boolean;
  };
  const scope = String(body.locationScope ?? '').toUpperCase();
  if (!VALID_SCOPES.has(scope)) {
    res.status(400).json({ error: `Invalid locationScope. Must be one of: ${Array.from(VALID_SCOPES).join(', ')}` });
    return;
  }
  if (body.lat != null || body.lng != null) {
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'lat (-90..90) and lng (-180..180) must both be valid numbers' });
      return;
    }
  }
  const updated = await geoRepository.updateOfferLocationScope(String(req.params.id), {
    locationScope: scope,
    merchantLocation: body.merchantLocation,
    lat: body.lat != null ? Number(body.lat) : null,
    lng: body.lng != null ? Number(body.lng) : null,
    branchName: body.branchName,
    branchAddress: body.branchAddress,
    clearPins: body.clearPins,
  });
  if (!updated) {
    res.status(404).json({ error: 'Offer not found' });
    return;
  }
  res.json(updated);
});

export const geoRoutes = router;
