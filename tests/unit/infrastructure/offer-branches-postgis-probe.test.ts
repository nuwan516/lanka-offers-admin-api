import { pool } from '@/infrastructure/db/db-client';
import {
  resetPostgisAvailabilityCache,
  syncOfferBranches,
} from '@/infrastructure/db/offer-branches';

jest.mock('@/infrastructure/db/db-client', () => {
  const mockQuery = jest.fn();
  return {
    pool: { query: mockQuery },
  };
});

describe('PostGIS probe must not abort a writer transaction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetPostgisAvailabilityCache();
  });

  it('probes pg_extension (not PostGIS_Version) and continues inserts when PostGIS is absent', async () => {
    const mocked = pool.query as unknown as jest.Mock;
    // DELETE offer_branches
    mocked.mockResolvedValueOnce({ rows: [] });
    // pg_extension probe → no postgis
    mocked.mockResolvedValueOnce({ rows: [] });
    // INSERT branch without geography
    mocked.mockResolvedValueOnce({ rows: [] });
    // UPDATE offers.geom = NULL path
    mocked.mockResolvedValueOnce({ rows: [] });

    const n = await syncOfferBranches(
      'offer-1',
      [
        {
          lat: 6.9,
          lng: 79.85,
          name: 'Outlet',
          coordinateStatus: 'VERIFIED',
          participationStatus: 'SOURCE_VERIFIED',
        },
      ],
      { locationScope: 'EXPLICIT_BRANCH' }
    );

    expect(n).toBe(1);
    const probeSql = String(mocked.mock.calls[1][0]);
    expect(probeSql).toContain('pg_extension');
    expect(probeSql).not.toContain('PostGIS_Version');
    const insertSql = String(mocked.mock.calls[2][0]);
    expect(insertSql).toContain('INSERT INTO offer_branches');
    expect(insertSql).not.toContain('ST_MakePoint');
  });
});
