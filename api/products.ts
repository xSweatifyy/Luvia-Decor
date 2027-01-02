import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
import { inventoryHandler } from '../server/inventory-handler.js';
import { requireAdminSession } from '../server/admin-auth.js';

const sql = neon(process.env.DATABASE_URL || '');

function cors(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  // Product and stock values are shared live across web, desktop and Android clients.
  // Prevent browsers, installed webviews or intermediary caches from serving stale stock.
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

function normalizeProduct(input: any) {
  const product = { ...(input || {}) };
  const title = String(product.title ?? product.name ?? '').trim();
  if (title) {
    product.title = title;
    if (!product.name) product.name = title;
  }
  if (!product.id) product.id = `prod-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const imageCandidates = [
    product.imageUrl,
    product.image,
    ...(Array.isArray(product.images) ? product.images : []),
    ...(Array.isArray(product.gallery) ? product.gallery : []),
  ];
  const images = [...new Set(
    imageCandidates
      .filter((v: any) => typeof v === 'string' && v.trim())
      .map((v: string) => v.trim())
  )];

  product.images = images;
  product.gallery = images;
  if (images[0]) product.imageUrl = images[0];
  return product;
}

// Remove duplicate rows while preserving every image URL. IMPORTANT: when a
// product is edited, its updated_at is newer than its original created_at, so
// the edited row must be kept instead of an older duplicate.
async function removeDuplicateProducts() {
  const rows = await sql`
    SELECT id, data, created_at, updated_at
    FROM products
    ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST
  `;
  const groups = new Map<string, any[]>();

  for (const row of rows as any[]) {
    const title = String(row.data?.title ?? row.data?.name ?? '').trim().toLowerCase();
    if (!title) continue;
    const list = groups.get(title) || [];
    list.push(row);
    groups.set(title, list);
  }

  for (const [, duplicates] of groups) {
    if (duplicates.length < 2) continue;

    // The first row is now the most recently updated copy.
    const keeper = duplicates[0];
    const merged = normalizeProduct(keeper.data);
    const allImages = new Set<string>(merged.images || []);

    for (const duplicate of duplicates.slice(1)) {
      const normalized = normalizeProduct(duplicate.data);
      for (const image of normalized.images || []) allImages.add(image);
    }

    merged.images = [...allImages];
    merged.gallery = [...allImages];
    if (merged.images[0]) merged.imageUrl = merged.images[0];

    await sql`
      UPDATE products
      SET data=${JSON.stringify(merged)}::jsonb, updated_at=NOW()
      WHERE id=${keeper.id}
    `;
    const idsToDelete = duplicates.slice(1).map((row: any) => row.id);
    for (const id of idsToDelete) {
      await sql`DELETE FROM products WHERE id=${id}`;
    }
  }
}

async function ensureInventoryTables() {
  await sql`CREATE TABLE IF NOT EXISTS inventory_movements (
    id BIGSERIAL PRIMARY KEY,
    product_id TEXT NOT NULL,
    sku TEXT,
    product_title TEXT,
    quantity_delta NUMERIC NOT NULL,
    quantity_before NUMERIC NOT NULL,
    quantity_after NUMERIC NOT NULL,
    reason TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    reference_id TEXT,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS inventory_movements_product_created_idx ON inventory_movements(product_id, created_at DESC)`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS inventory_movements_reference_unique ON inventory_movements(source,reference_id,product_id) WHERE reference_id IS NOT NULL`;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    const inventoryActions = new Set(['closures','sessions','alerts','report','acknowledge','close','start','count','finalize','cashbook-report','cashbook-closures','cashbook-entry','cashbook-settings','cashbook-close']);
    if (inventoryActions.has(String(req.query.action || ''))) return await inventoryHandler(req,res);
    await sql`
      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await ensureInventoryTables();
    await removeDuplicateProducts();

    const action = String(req.query.action || '');
    if (action === 'sync' && req.method === 'POST') {
      if (!await requireAdminSession(req, res, { write: true })) return;
      const incoming = Array.isArray(req.body?.products) ? req.body.products : [];
      if (incoming.length > 1000) return res.status(400).json({ error: 'Synchronizace může obsahovat nejvýše 1000 produktů.' });
      const synced: any[] = [];
      for (const raw of incoming) {
        const product = normalizeProduct(raw);
        if (!product.id || !String(product.title || '').trim()) continue;
        const existing = await sql`SELECT data FROM products WHERE id=${product.id} LIMIT 1`;
        const previous = existing[0]?.data || null;
        const merged = previous
          ? {
              ...product,
              // Inventory is authoritative in the database. A desktop/mobile client
              // syncing an older product snapshot must never roll stock backwards.
              ...(previous.stockQuantity !== undefined && previous.stockQuantity !== null
                ? { stockQuantity: previous.stockQuantity, inStock: Number(previous.stockQuantity) > 0 }
                : {}),
              ...(previous.warehouseId !== undefined ? { warehouseId: previous.warehouseId } : {})
            }
          : product;
        await sql`INSERT INTO products (id,data) VALUES (${product.id},${JSON.stringify(merged)}::jsonb)
          ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
        synced.push(merged);
      }
      return res.status(200).json({ success: true, products: synced });
    }

    if (action === 'stock' && req.method === 'POST') {
      const body = req.body || {};
      const adminUser = await requireAdminSession(req, res, { write: true });
      if (!adminUser) return;
      const productId = String(body.productId || body.product?.id || '').trim();
      if (!productId) return res.status(400).json({ error: 'Chybí ID produktu.' });
      if (body.product && typeof body.product === 'object') {
        const product = normalizeProduct(body.product);
        await sql`INSERT INTO products (id,data) VALUES (${product.id},${JSON.stringify(product)}::jsonb) ON CONFLICT(id) DO NOTHING`;
      }
      const hasAbsolute = body.stockQuantity !== undefined && body.stockQuantity !== null && body.stockQuantity !== '';
      const absolute = hasAbsolute ? Number(body.stockQuantity) : 0;
      const delta = Number(body.delta ?? 0);
      if ((hasAbsolute && (!Number.isInteger(absolute) || absolute < 0)) || (!hasAbsolute && (!Number.isInteger(delta) || delta === 0))) return res.status(400).json({ error: 'Zadejte nezáporný celý počet kusů nebo nenulovou celočíselnou změnu.' });
      const reason = String(body.reason || (hasAbsolute ? 'Ruční nastavení skladu' : 'Ruční skladový pohyb')).trim().slice(0,240);
      const source = String(body.source || 'manual').slice(0,40);
      const actor = String(adminUser.email || '').trim().toLowerCase();
      const rows = await sql`
        WITH target AS (
          SELECT id,data,COALESCE(NULLIF(data->>'stockQuantity','')::numeric,0) AS previous
          FROM products WHERE id=${productId} FOR UPDATE
        ), desired AS (
          SELECT id,data,previous,
            ${hasAbsolute}::boolean AS absolute_mode,
            CASE WHEN ${hasAbsolute}::boolean THEN ${absolute}::numeric ELSE previous + ${delta}::numeric END AS next
          FROM target
        ), updated AS (
          UPDATE products p SET
            data=jsonb_set(jsonb_set(p.data,'{stockQuantity}',to_jsonb(desired.next),true),'{inStock}',to_jsonb(desired.next>0),true),
            updated_at=NOW()
          FROM desired WHERE p.id=desired.id AND desired.next>=0
          RETURNING p.id,p.data,desired.previous,desired.next
        ), logged AS (
          INSERT INTO inventory_movements(product_id,sku,product_title,quantity_delta,quantity_before,quantity_after,reason,source,reference_id,created_by)
          SELECT updated.id,updated.data->>'sku',COALESCE(updated.data->>'title',updated.data->>'name'),updated.next-updated.previous,updated.previous,updated.next,${reason},${source},${String(body.referenceId || '') || null},${actor}
          FROM updated WHERE updated.next<>updated.previous RETURNING id
        )
        SELECT updated.id,updated.data,updated.previous,updated.next,(SELECT COUNT(*) FROM logged) AS movement_count FROM updated
      `;
      if (!rows.length) return res.status(409).json({ error: 'Produkt neexistuje nebo by sklad klesl pod nulu.' });
      return res.status(200).json({ success: true, product: rows[0].data, previous: Number(rows[0].previous), stockQuantity: Number(rows[0].next), movementLogged: Number(rows[0].movement_count)>0 });
    }

    if (action === 'history' && req.method === 'GET') {
      if (!await requireAdminSession(req, res)) return;
      const productId = String(req.query.productId || '').trim();
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const rows = productId
        ? await sql`SELECT * FROM inventory_movements WHERE product_id=${productId} ORDER BY created_at DESC LIMIT ${limit}`
        : await sql`SELECT * FROM inventory_movements ORDER BY created_at DESC LIMIT ${limit}`;
      return res.status(200).json(rows);
    }

    if (['POST', 'PUT', 'DELETE'].includes(String(req.method))) {
      if (!await requireAdminSession(req, res, { write: true })) return;
    }

    if (req.method === 'GET') {
      const id = typeof req.query.id === 'string' ? req.query.id : '';
      if (id) {
        const rows = await sql`SELECT data FROM products WHERE id=${id} LIMIT 1`;
        return rows.length ? res.status(200).json(normalizeProduct(rows[0].data)) : res.status(404).json({ error: 'Produkt nenalezen.' });
      }
      const rows = await sql`SELECT data FROM products ORDER BY updated_at DESC NULLS LAST, created_at DESC`;
      return res.status(200).json(rows.map((r: any) => normalizeProduct(r.data)));
    }

    if (req.method === 'POST') {
      const product = normalizeProduct(req.body);
      if (!String(product.title || '').trim()) return res.status(400).json({ error: 'Název produktu je povinný.' });

      const existing = await sql`
        SELECT id, data FROM products
        WHERE LOWER(TRIM(COALESCE(data->>'title', data->>'name', ''))) = LOWER(TRIM(${product.title}))
        ORDER BY updated_at DESC
        LIMIT 1
      `;
      const existingById = await sql`SELECT data FROM products WHERE id=${product.id} LIMIT 1`;
      if (existingById.length) {
        if (existingById[0].data?.stockQuantity !== undefined && existingById[0].data?.stockQuantity !== null) {
          product.stockQuantity = existingById[0].data.stockQuantity;
          product.inStock = Number(product.stockQuantity) > 0;
        }
        if (existingById[0].data?.warehouseId !== undefined) product.warehouseId = existingById[0].data.warehouseId;
      }
      if (existing.length && !req.body?.id) {
        const existingProduct = normalizeProduct(existing[0].data);
        product.id = existing[0].id;
        if (existingProduct.stockQuantity !== undefined && existingProduct.stockQuantity !== null) {
          product.stockQuantity = existingProduct.stockQuantity;
          product.inStock = Number(product.stockQuantity) > 0;
        }
        if (existingProduct.warehouseId !== undefined) product.warehouseId = existingProduct.warehouseId;
        product.images = [...new Set([...(existingProduct.images || []), ...(product.images || [])])];
        product.gallery = product.images;
        if (product.images[0]) product.imageUrl = product.images[0];
      }

      await sql`
        INSERT INTO products (id,data)
        VALUES (${product.id},${JSON.stringify(product)}::jsonb)
        ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()
      `;
      await removeDuplicateProducts();
      return res.status(201).json(product);
    }

    const id = typeof req.query.id === 'string' ? req.query.id : '';
    if (!id) return res.status(400).json({ error: 'Chybí ID produktu.' });

    if (req.method === 'PUT') {
      const rows = await sql`SELECT data FROM products WHERE id=${id} LIMIT 1`;
      if (!rows.length) return res.status(404).json({ error: 'Produkt nenalezen.' });
      const merged = normalizeProduct({ ...rows[0].data, ...(req.body || {}), id });
      // Legacy PUT clients may submit stale full-product snapshots. Stock can only
      // be changed through the transactional action=stock endpoint.
      if (rows[0].data?.stockQuantity !== undefined && rows[0].data?.stockQuantity !== null) {
        merged.stockQuantity = rows[0].data.stockQuantity;
        merged.inStock = Number(merged.stockQuantity) > 0;
      }
      if (rows[0].data?.warehouseId !== undefined) merged.warehouseId = rows[0].data.warehouseId;
      await sql`UPDATE products SET data=${JSON.stringify(merged)}::jsonb,updated_at=NOW() WHERE id=${id}`;
      await removeDuplicateProducts();
      return res.status(200).json(merged);
    }

    if (req.method === 'DELETE') {
      await sql`DELETE FROM products WHERE id=${id}`;
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Metoda není podporovaná.' });
  } catch (error: any) {
    console.error('Products API error:', error);
    return res.status(500).json({ error: 'Produkt se nepodařilo uložit.', details: error?.message || String(error) });
  }
}
