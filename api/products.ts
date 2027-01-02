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
  await sql`ALTER TABLE inventory_movements ADD COLUMN IF NOT EXISTS loss_value NUMERIC`;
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
      let stockProduct: any = null;
      if (body.product && typeof body.product === 'object') {
        const exists = await sql`SELECT id FROM products WHERE id=${productId} LIMIT 1`;
        if (exists.length) {
          // Existing products receive only fields changed by this client. The
          // database-side JSONB merge preserves unrelated, newer edits.
          stockProduct = { ...body.product, id: productId };
        } else {
          stockProduct = normalizeProduct({ ...body.product, id: productId });
          if (!String(stockProduct.title || '').trim()) return res.status(400).json({ error: 'Produkt nemá povinný název.' });
          await sql`INSERT INTO products (id,data) VALUES (${productId},${JSON.stringify(stockProduct)}::jsonb) ON CONFLICT(id) DO NOTHING`;
        }
      }
      // Merge changed product fields and the stock change in one row-locked
      // statement so unrelated fields and concurrent edits are preserved.
      const productPatch = stockProduct ? JSON.stringify(stockProduct) : '{}';
      const hasAbsolute = body.stockQuantity !== undefined && body.stockQuantity !== null && body.stockQuantity !== '';
      const absolute = hasAbsolute ? Number(body.stockQuantity) : 0;
      const delta = Number(body.delta ?? 0);
      if ((hasAbsolute && !Number.isInteger(absolute)) || (!hasAbsolute && (!Number.isInteger(delta) || delta === 0))) return res.status(400).json({ error: 'Zadejte celé číslo nebo nenulovou celočíselnou změnu.' });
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
            data=jsonb_set(jsonb_set(p.data || ${productPatch}::jsonb,'{stockQuantity}',to_jsonb(desired.next),true),'{inStock}',to_jsonb(desired.next>0),true),
            updated_at=NOW()
          FROM desired WHERE p.id=desired.id
          RETURNING p.id,p.data,desired.previous,desired.next
        ), logged AS (
          INSERT INTO inventory_movements(product_id,sku,product_title,quantity_delta,quantity_before,quantity_after,reason,source,reference_id,created_by)
          SELECT updated.id,updated.data->>'sku',COALESCE(updated.data->>'title',updated.data->>'name'),updated.next-updated.previous,updated.previous,updated.next,${reason},${source},${String(body.referenceId || '') || null},${actor}
          FROM updated WHERE updated.next<>updated.previous RETURNING id
        )
        SELECT updated.id,updated.data,updated.previous,updated.next,(SELECT COUNT(*) FROM logged) AS movement_count FROM updated
      `;
      if (!rows.length) return res.status(404).json({ error: 'Produkt neexistuje.' });
      return res.status(200).json({ success: true, product: rows[0].data, previous: Number(rows[0].previous), stockQuantity: Number(rows[0].next), movementLogged: Number(rows[0].movement_count)>0 });
    }


    if (action === 'writeoff' && req.method === 'POST') {
      const body=req.body||{};
      const adminUser=await requireAdminSession(req,res,{write:true});
      if(!adminUser)return;
      const productId=String(body.productId||'').trim();
      const quantity=Number(body.quantity);
      const reason=String(body.reason||'Odpis / ztráta zboží').trim().slice(0,240);
      if(!productId||!Number.isInteger(quantity)||quantity<=0)return res.status(400).json({error:'Vyberte produkt a zadejte kladný celý počet kusů k odpisu.'});
      const actor=String(adminUser.email||'').trim().toLowerCase();
      const rows=await sql`
        WITH target AS (
          SELECT id,data,COALESCE(NULLIF(data->>'stockQuantity','')::numeric,0) AS previous
          FROM products WHERE id=${productId} FOR UPDATE
        ), desired AS (
          SELECT id,data,previous,previous-${quantity}::numeric AS next FROM target
        ), updated AS (
          UPDATE products p SET
            data=jsonb_set(jsonb_set(p.data,'{stockQuantity}',to_jsonb(desired.next),true),'{inStock}',to_jsonb(desired.next>0),true),
            updated_at=NOW()
          FROM desired WHERE p.id=desired.id
          RETURNING p.id,p.data,desired.previous,desired.next
        ), logged AS (
          INSERT INTO inventory_movements(product_id,sku,product_title,quantity_delta,quantity_before,quantity_after,reason,source,created_by,loss_value)
          SELECT updated.id,updated.data->>'sku',COALESCE(updated.data->>'title',updated.data->>'name'),updated.next-updated.previous,updated.previous,updated.next,${reason},'writeoff',${actor},
            COALESCE(NULLIF(updated.data->>'purchasePrice','')::numeric,NULLIF(updated.data->>'costPrice','')::numeric,NULLIF(updated.data->>'buyPrice','')::numeric,0)*${quantity}
          FROM updated RETURNING id
        )
        SELECT updated.id,updated.data,updated.previous,updated.next,(SELECT COUNT(*) FROM logged) AS movement_count FROM updated
      `;
      if(!rows.length)return res.status(404).json({error:'Produkt nebyl nalezen.'});
      return res.status(200).json({success:true,product:rows[0].data,previous:Number(rows[0].previous),stockQuantity:Number(rows[0].next),quantity,reason});
    }

    if (action === 'movement-totals' && req.method === 'GET') {
      if (!await requireAdminSession(req, res)) return;
      const rows = await sql`
        SELECT product_id,
          COALESCE(SUM(CASE WHEN quantity_delta > 0 THEN quantity_delta ELSE 0 END),0) AS received,
          COALESCE(SUM(CASE WHEN quantity_delta < 0 THEN ABS(quantity_delta) ELSE 0 END),0) AS issued
        FROM inventory_movements
        GROUP BY product_id
      `;
      const totals: Record<string,{received:number;issued:number}> = {};
      for (const row of rows) totals[String(row.product_id)] = { received:Number(row.received)||0, issued:Number(row.issued)||0 };
      return res.status(200).json(totals);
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
        return res.status(201).json(product);
    }

    const id = typeof req.query.id === 'string' ? req.query.id : '';
    if (!id) return res.status(400).json({ error: 'Chybí ID produktu.' });

    if (req.method === 'PUT') {
      const patch: any = { ...(req.body || {}), id };
      // Stock is changed only through the row-locked action=stock endpoint.
      // An omitted field stays untouched, so parallel edits to different fields
      // merge instead of replacing each other's complete product snapshots.
      delete patch.stockQuantity;
      delete patch.inStock;
      const rows = await sql`
        UPDATE products
        SET data = data || ${JSON.stringify(patch)}::jsonb, updated_at=NOW()
        WHERE id=${id}
        RETURNING data
      `;
      if (!rows.length) return res.status(404).json({ error: 'Produkt nenalezen.' });
      return res.status(200).json(rows[0].data);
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
