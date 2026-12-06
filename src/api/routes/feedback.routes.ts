import { Router, Request, Response } from 'express';
import { pool } from '@/infrastructure/db/db-client';

const router = Router();

router.get('/feedback', async (req: Request, res: Response) => {
  const limit = Math.min(parseInt(String(req.query.limit ?? '50'), 10) || 50, 200);
  const offset = Math.max(parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);

  const countRes = await pool.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM consumer_feedback_responses`,
  );
  const listRes = await pool.query<{
    id: string;
    answers: Record<string, string>;
    source: string | null;
    locale: string | null;
    created_at: string;
  }>(
    `SELECT id, answers, source, locale, created_at
     FROM consumer_feedback_responses
     ORDER BY created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset],
  );

  res.json({
    items: listRes.rows.map((r) => ({
      id: r.id,
      answers: r.answers,
      source: r.source,
      locale: r.locale,
      createdAt: r.created_at,
    })),
    total: parseInt(countRes.rows[0]?.n ?? '0', 10),
    limit,
    offset,
  });
});

export const feedbackRoutes = router;
