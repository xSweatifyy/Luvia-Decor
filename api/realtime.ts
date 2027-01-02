import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createRealtime, rawSql } from '@neon/realtime/server';

type RevisionRow = { id: number; revision: string; updated_at: Date };

function databaseName() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not configured.');
  return decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, '').split('/')[0] || 'neondb');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  try {
    const secret = process.env.NEON_REALTIME_SECRET;
    if (!secret) return res.status(503).json({ error: 'Realtime is not configured on the server.' });
    const realtime = createRealtime({ secret, db: databaseName() });
    // This live query exposes only a monotonically increasing revision, never business or customer data.
    const query = rawSql<RevisionRow>(
      'SELECT id, revision, updated_at FROM public.app_sync_revision WHERE id = 1'
    );
    const sealedQuery = await realtime.seal({ query });
    return res.status(200).json(sealedQuery);
  } catch (error: any) {
    console.error('Realtime seal error:', error);
    return res.status(503).json({ error: 'Live synchronization is temporarily unavailable.' });
  }
}
