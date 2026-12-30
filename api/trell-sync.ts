import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
import { timingSafeEqual } from 'node:crypto';

const sql = neon(process.env.DATABASE_URL || '');
const MAX_LINES = 500;

function authorized(req: VercelRequest): boolean {
  const expected = String(process.env.TRELL_SYNC_TOKEN || '');
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

function normalizeSku(value: unknown): string {
  return String(value ?? '').trim().toUpperCase();
}

function skuCandidates(value: unknown): string[] {
  const sku = normalizeSku(value);
  if (!sku) return [];
  const candidates = [sku];
  // TRELL XML uses an X prefix while its movement TXT files omit it.
  if (/^\d+$/.test(sku)) candidates.push(`X${sku}`);
  return [...new Set(candidates)];
}

function jsonError(res: VercelResponse, status: number, error: string) {
  return res.status(status).json({ ok: false, error });
}

async function ensureLedger() {
  await sql`
    CREATE TABLE IF NOT EXISTS trell_sync_ledger (
      id BIGSERIAL PRIMARY KEY,
      document_type TEXT NOT NULL,
      document_id TEXT NOT NULL,
      line_key TEXT NOT NULL,
      sku TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity_delta NUMERIC NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(document_type, document_id, line_key)
    )
  `;
}

async function findProduct(sku: string) {
  const candidates = skuCandidates(sku);
  if (!candidates.length) return { status: 'missing_sku' as const };
  const rows = await sql`
    SELECT id, data
    FROM products
    WHERE UPPER(TRIM(COALESCE(data->>'sku',''))) = ANY(${candidates}::text[])
    LIMIT 3
  `;
  if (!rows.length) return { status: 'unmatched' as const };
  if (rows.length !== 1) return { status: 'ambiguous' as const };
  return { status: 'matched' as const, id: String(rows[0].id), data: rows[0].data };
}

async function inventory(req: VercelRequest, res: VercelResponse) {
  const body = req.body || {};
  const doc = body.document || {};
  const type = String(doc.type || '');
  const documentId = String(doc.id || doc.number || '').trim();
  const lines = Array.isArray(body.lines) ? body.lines : [];
  const mode = body.mode === 'apply' ? 'apply' : 'preview';

  if (!['receipt', 'issue'].includes(type)) return jsonError(res, 400, 'Typ dokladu musí být receipt nebo issue.');
  if (!documentId) return jsonError(res, 400, 'Doklad musí mít číslo nebo ID.');
  if (!lines.length || lines.length > MAX_LINES) return jsonError(res, 400, `Doklad musí obsahovat 1 až ${MAX_LINES} položek.`);

  await ensureLedger();
  const prepared: any[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] || {};
    const sku = normalizeSku(line.sku || line.code);
    const quantity = Number(line.quantity);
    if (!sku || !Number.isFinite(quantity) || quantity <= 0) {
      prepared.push({ line: i, sku, status: 'invalid_line', reason: 'Chybí SKU nebo kladné množství.' });
      continue;
    }
    const match = await findProduct(sku);
    const delta = type === 'receipt' ? quantity : -quantity;
    const stock = match.status === 'matched' ? Number(match.data.stockQuantity ?? 0) : null;
    prepared.push({
      line: String(line.lineId ?? i + 1),
      inputSku: sku,
      matchedSku: match.status === 'matched' ? String(match.data.sku) : null,
      productId: match.status === 'matched' ? match.id : null,
      title: match.status === 'matched' ? String(match.data.title || match.data.name || '') : '',
      quantity,
      delta,
      currentStock: stock,
      resultingStock: stock === null ? null : stock + delta,
      status: match.status === 'matched' ? (stock + delta < 0 ? 'insufficient_stock' : 'ready') : match.status,
    });
  }

  const seenSkus = new Set<string>();
  for (const item of prepared) {
    if (item.matchedSku) {
      if (seenSkus.has(item.matchedSku)) item.status = 'duplicate_sku_line';
      seenSkus.add(item.matchedSku);
    }
  }

  if (mode === 'preview') {
    return res.status(200).json({
      ok: true, mode: 'preview', document: { type, id: documentId, date: doc.date || null },
      lines: prepared, canApply: prepared.length > 0 && prepared.every(x => x.status === 'ready'),
      writesEnabled: process.env.TRELL_SYNC_WRITE_ENABLED === 'true',
    });
  }

  if (process.env.TRELL_SYNC_WRITE_ENABLED !== 'true') {
    return jsonError(res, 403, 'Zápis je vypnutý. Nastavte TRELL_SYNC_WRITE_ENABLED=true až po kontrole SKU a zálohy.');
  }
  if (prepared.some(x => x.status !== 'ready')) {
    return res.status(409).json({ ok: false, error: 'Doklad obsahuje nevyřešené nebo neproveditelné položky. Nic nebylo zapsáno.', lines: prepared });
  }

  const statements = prepared.map((item: any) => sql`
    WITH target AS (
      SELECT id, data, COALESCE(NULLIF(data->>'stockQuantity','')::numeric, 0) AS stock
      FROM products
      WHERE id = ${item.productId}
        AND UPPER(TRIM(COALESCE(data->>'sku',''))) = ${item.matchedSku}
      FOR UPDATE
    ),
    claimed AS (
      INSERT INTO trell_sync_ledger
        (document_type, document_id, line_key, sku, product_id, quantity_delta)
      SELECT ${type}, ${documentId}, ${String(item.line)}, ${item.matchedSku}, target.id, ${item.delta}
      FROM target
      WHERE target.stock + ${item.delta} >= 0
      ON CONFLICT (document_type, document_id, line_key) DO NOTHING
      RETURNING product_id, quantity_delta
    ),
    updated AS (
      UPDATE products p
      SET data = jsonb_set(
        jsonb_set(p.data, '{stockQuantity}', to_jsonb((COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0) + claimed.quantity_delta)), true),
        '{inStock}', to_jsonb((COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0) + claimed.quantity_delta) > 0), true
      ),
      updated_at = NOW()
      FROM claimed
      WHERE p.id = claimed.product_id
      RETURNING p.id, p.data->>'sku' AS sku, p.data->>'stockQuantity' AS stock
    )
    SELECT id, sku, stock FROM updated
  `);
  const transactionResults = await sql.transaction(statements);
  const applied = transactionResults.map((rows: any[], index: number) => {
    const item = prepared[index];
    if (rows?.length) return { line: item.line, status: 'applied', ...rows[0] };
    return { line: item.line, status: 'already_processed_or_stock_changed' };
  });

  return res.status(200).json({ ok: true, mode: 'apply', document: { type, id: documentId }, results: applied });
}

async function orderFeed(res: VercelResponse) {
  const rows = await sql`
    SELECT o.id, o.data
    FROM orders o
    WHERE COALESCE(o.data->>'status','') NOT IN ('zruseno')
    ORDER BY o.created_at ASC
    LIMIT 200
  `;
  const orders = [];
  const blocked: any[] = [];
  for (const row of rows as any[]) {
    const order = row.data || {};
    const items = Array.isArray(order.items) ? order.items : [];
    const lines = [];
    let complete = true;
    for (const item of items) {
      const productId = String(item.productId || item.id || '');
      const products = productId ? await sql`SELECT data FROM products WHERE id=${productId} LIMIT 1` : [];
      const sku = products[0]?.data?.sku ? String(products[0].data.sku) : '';
      if (!sku) { complete = false; blocked.push({ orderNumber: order.orderNumber || row.id, product: item.title || '', reason: 'Produkt nemá vyplněné SKU.' }); }
      lines.push({ sku: sku || null, title: item.title || '', quantity: Number(item.quantity || 1) });
    }
    if (complete) orders.push({
      orderId: String(row.id),
      orderNumber: String(order.orderNumber || row.id),
      createdAt: order.createdAt || null,
      customerName: order.customer?.fullName || '',
      lines,
      note: `E-shop Luvia Decor – objednávka ${order.orderNumber || row.id}`,
    });
  }
  return res.status(200).json({
    ok: true, format: 'trell-order-feed-v1',
    message: 'Toto je datový export pro převod do importního formátu TRELL. Není to potvrzení importu do TRELLu.',
    orders, blocked,
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return jsonError(res, 405, 'Použijte POST.');
  if (!authorized(req)) return jsonError(res, 401, 'Neplatný nebo nenastavený synchronizační token.');
  try {
    if (req.body?.action === 'orders') return await orderFeed(res);
    if (req.body?.action === 'inventory') return await inventory(req, res);
    return jsonError(res, 400, 'Neznámá akce. Použijte orders nebo inventory.');
  } catch (error: any) {
    console.error('TRELL sync error:', error);
    return jsonError(res, 500, 'Synchronizaci se nepodařilo dokončit.');
  }
}
