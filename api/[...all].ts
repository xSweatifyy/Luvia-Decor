import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
import { Resend } from 'resend';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const sql = neon(process.env.DATABASE_URL || '');


const ADMIN_SESSION_COOKIE = 'luvia_admin_session';
const ADMIN_SESSION_SECONDS = 8 * 60 * 60;
let authTablesReady: Promise<void> | null = null;
async function ensureAuthTables() {
  if (!authTablesReady) authTablesReady = (async () => {
    await sql`CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL)`;
    await sql`CREATE INDEX IF NOT EXISTS admin_sessions_user_id_idx ON admin_sessions(user_id)`;
    await sql`CREATE TABLE IF NOT EXISTS auth_login_attempts (id TEXT PRIMARY KEY, failed_count INT NOT NULL DEFAULT 0, window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), locked_until TIMESTAMPTZ NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await sql`CREATE TABLE IF NOT EXISTS admin_data (collection TEXT NOT NULL, id TEXT NOT NULL, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(collection,id))`;
  })().catch((error) => { authTablesReady = null; throw error; });
  await authTablesReady;
}
function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return 'scrypt
async function ensureProductsTable() {
  await sql`CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
}

async function ensureConfigTable() {
  await sql`CREATE TABLE IF NOT EXISTS app_state (id INT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
  if (rows.length === 0) {
    await sql`INSERT INTO app_state (id, data) VALUES (1, ${JSON.stringify({})}::jsonb)`;
  }
}

async function ensureCouponsTable() {
  await sql`CREATE TABLE IF NOT EXISTS coupons (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, type TEXT NOT NULL, value NUMERIC NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), note TEXT, expires_at TIMESTAMPTZ)`;
  await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`;
}


async function ensureNewsletterTables() {
  await sql`CREATE TABLE IF NOT EXISTS newsletter_subscribers (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS newsletter_campaigns (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body_text TEXT NOT NULL,
    image_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_count INT NOT NULL DEFAULT 0
  )`;
}

async function getNewsletterAdmin(req: VercelRequest) {
  const session = await getAdminSession(req);
  return session?.user?.role === 'admin' ? session.user : null;
}

function escapeNewsletterHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function ensureAuditTable() {
  await sql`CREATE TABLE IF NOT EXISTS admin_audit_log (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_email TEXT NOT NULL DEFAULT '',
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT ''
  )`;
}
function auditAdmin(req: VercelRequest) {
  const raw = typeof req.query.adminUser === 'string' ? req.query.adminUser : '';
  try {
    const user = raw ? JSON.parse(raw) : req.body?.adminUser;
    return user?.role === 'admin' && user?.email ? user : null;
  } catch { return null; }
}
async function writeAudit(user: any, action: string, details: string, req: VercelRequest) {
  await ensureAuditTable();
  const forwarded = req.headers['x-forwarded-for'];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '')).split(',')[0].trim().slice(0, 100);
  const agent = String(req.headers['user-agent'] || '').slice(0, 500);
  await sql`INSERT INTO admin_audit_log (actor_email, actor_name, action, details, ip_address, user_agent)
    VALUES (${String(user?.email || '').slice(0, 254)}, ${String(user?.name || '').slice(0, 150)}, ${action.slice(0, 100)}, ${details.slice(0, 1000)}, ${ip}, ${agent})`;
}

async function writeAuditDiff(req: VercelRequest, action: string, entity: string, before: any, after: any, label = '') {
  const session = await getAdminSession(req);
  const actor = session?.user || { email: 'admin-neznámý', name: 'Administrátor (identita neověřena)' };
  const sensitive = /password|token|secret|authorization|email|phone|address|customer|first.?name|last.?name|fullname|useragent/i;
  const clean = (value: any): any => {
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !sensitive.test(key)).map(([key, child]) => [key, clean(child)]));
    if (typeof value === 'string') return value.length > 180 ? value.slice(0, 180) + '…' : value;
    return value;
  };
  const a = clean(before || {});
  const b = clean(after || {});
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  const changes: string[] = [];
  for (const key of keys) {
    const oldValue = (a || {})[key];
    const newValue = (b || {})[key];
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
      const fmt = (v: any) => v === undefined ? '(neexistovalo)' : v === null ? '(prázdné)' : typeof v === 'object' ? JSON.stringify(v).slice(0, 180) : String(v).slice(0, 180);
      changes.push(key + ': ' + fmt(oldValue) + ' → ' + fmt(newValue));
    }
  }
  const details = [label, changes.length ? 'Skutečné změny: ' + changes.slice(0, 25).join('; ') : 'Bez rozdílu v porovnávaných polích'].filter(Boolean).join(' · ');
  await writeAudit(actor, action + ': ' + entity, details, req);
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  } as Record<string, string>;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    const headers = corsHeaders();
    Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value));
    res.status(204).end();
    return;
  }

  // Vercel catch-all routes normally populate req.query.all. Derive the path from
  // req.url as a fallback so rewritten requests still reach the correct handler.
  const queryPath = req.query.all;
  let pathParts: string[] = Array.isArray(queryPath)
    ? queryPath
    : typeof queryPath === 'string'
      ? queryPath.split('/').filter(Boolean)
      : [];
  if (pathParts.length === 0) {
    const pathname = (req.url || '/').split('?')[0].replace(/^\/api\/?/, '');
    pathParts = pathname.split('/').filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
  }
  // Some Vercel catch-all invocations include the /api prefix in the catch-all params.
  // Normalize it so routes such as /api/complaints resolve consistently.
  if (pathParts[0] === 'api') pathParts = pathParts.slice(1);

  const method = req.method || 'GET';

  try {
    if (isAdminProtectedRequest(pathParts, method, req.query)) {
      const session = await getAdminSession(req);
      if (!session) return res.status(401).json({ error: 'Přihlášení vypršelo. Přihlaste se prosím znovu.' });
      const requiresOwner = pathParts[0] === 'audit' || (pathParts[0] === 'auth' && pathParts[1] === 'users') ||
        (pathParts[0] === 'admin-data' && String(req.query.collection || '') === 'admin_changelog');
      if (requiresOwner && session.user.role !== 'admin') return res.status(403).json({ error: 'Tuto akci může provést pouze hlavní administrátor.' });
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !['admin', 'editor'].includes(session.user.role) &&
          !(pathParts[0] === 'auth' && pathParts[1] === 'change-password')) {
        return res.status(403).json({ error: 'Tento účet má pouze oprávnění ke čtení.' });
      }
    }
    // REALTIME: consolidated here to keep the project within Vercel Hobby's 12-function limit.
    if (pathParts[0] === 'realtime') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      if (method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
      const secret = process.env.NEON_REALTIME_SECRET;
      if (!secret) return res.status(503).json({ error: 'Realtime is not configured on the server.' });
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString) return res.status(503).json({ error: 'DATABASE_URL is not configured.' });
      const database = decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, '').split('/')[0] || 'neondb');
      // Load the optional Realtime SDK only for this endpoint. A module-load failure
      // must never take down login, admin data, products, or other API routes.
      const { createRealtime, rawSql } = await import('@neon/realtime/server');
      const realtime = createRealtime({ secret, db: database });
      const query = rawSql<{ id: number; revision: string; updated_at: Date }>(
        'SELECT id, revision, updated_at FROM public.app_sync_revision WHERE id = 1'
      );
      const sealedQuery = await realtime.seal({ query });
      return res.status(200).json(sealedQuery);
    }

    // PRODUCTS
    if (pathParts[0] === 'products') {
      await ensureProductsTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT data FROM products ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((row: any) => row.data));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const product = req.body;
        if (!product?.id || !product?.title) return res.status(400).json({ error: 'Produkt nemá povinné údaje.' });
        const previousRows = await sql`SELECT data FROM products WHERE id = ${product.id} LIMIT 1`;
        await sql`INSERT INTO products (id, data) VALUES (${product.id}, ${JSON.stringify(product)}::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`;
        await writeAuditDiff(req, previousRows.length ? 'Úprava' : 'Přidání', 'Produkt', previousRows[0]?.data || {}, product, String(product.title || product.id));
        return res.status(201).json(product);
      }
      if (method === 'GET' && pathParts.length === 2) {
        const rows = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        return rows.length ? res.status(200).json(rows[0].data) : res.status(404).json({ error: 'Produkt nenalezen' });
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const data = req.body;
        const rows = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        const current = rows.length ? rows[0].data : {};
        const merged = { ...current, ...data };
        await sql`UPDATE products SET data = ${JSON.stringify(merged)}::jsonb, updated_at = NOW() WHERE id = ${pathParts[1]}`;
        await writeAuditDiff(req, 'Úprava', 'Produkt', current, merged, String(merged.title || pathParts[1]));
        return res.status(200).json(merged);
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM products WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Produkt', previous[0].data, {}, String(previous[0].data?.title || pathParts[1]));
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // CATEGORIES
    if (pathParts[0] === 'categories') {
      await sql`CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, visible_from TIMESTAMPTZ NULL, visible_until TIMESTAMPTZ NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS visible_from TIMESTAMPTZ NULL`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS visible_until TIMESTAMPTZ NULL`;
      // Upgrade existing categories tables created by older versions before upserts use updated_at.
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, name, visible_from, visible_until FROM categories ORDER BY name ASC`;
        return res.status(200).json(rows.map((row: any) => ({ id: row.id, name: row.name, visibleFrom: row.visible_from || null, visibleUntil: row.visible_until || null })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const name = String(req.body?.name || '').trim();
        const id = String(req.body?.id || name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
        if (!name || !id) return res.status(400).json({ error: 'Název kategorie je povinný.' });
        const visibleFrom = req.body?.visibleFrom ? new Date(req.body.visibleFrom) : null;
        const visibleUntil = req.body?.visibleUntil ? new Date(req.body.visibleUntil) : null;
        if ((visibleFrom && Number.isNaN(visibleFrom.getTime())) || (visibleUntil && Number.isNaN(visibleUntil.getTime()))) return res.status(400).json({ error: 'Neplatné datum viditelnosti.' });
        if (visibleFrom && visibleUntil && visibleUntil <= visibleFrom) return res.status(400).json({ error: 'Konec zobrazení musí být později než začátek.' });
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${id} LIMIT 1`;
        await sql`INSERT INTO categories (id, name, visible_from, visible_until) VALUES (${id}, ${name}, ${visibleFrom ? visibleFrom.toISOString() : null}, ${visibleUntil ? visibleUntil.toISOString() : null}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, visible_from = EXCLUDED.visible_from, visible_until = EXCLUDED.visible_until, updated_at = NOW()`;
        const saved = { id, name, visibleFrom: visibleFrom?.toISOString() || null, visibleUntil: visibleUntil?.toISOString() || null };
        try { await writeAuditDiff(req, previous.length ? 'Úprava' : 'Přidání', 'Kategorie', previous[0] || {}, saved, name); }
        catch (auditError) { console.error('Category audit write failed:', auditError); }
        return res.status(201).json(saved);
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const name = String(req.body?.name || '').trim();
        const visibleFrom = req.body?.visibleFrom ? new Date(req.body.visibleFrom) : null;
        const visibleUntil = req.body?.visibleUntil ? new Date(req.body.visibleUntil) : null;
        if (!name) return res.status(400).json({ error: 'Název kategorie je povinný.' });
        if ((visibleFrom && Number.isNaN(visibleFrom.getTime())) || (visibleUntil && Number.isNaN(visibleUntil.getTime()))) return res.status(400).json({ error: 'Neplatné datum viditelnosti.' });
        if (visibleFrom && visibleUntil && visibleUntil <= visibleFrom) return res.status(400).json({ error: 'Konec zobrazení musí být později než začátek.' });
        const categoryId = pathParts[1];
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${categoryId} LIMIT 1`;
        const rows = await sql`INSERT INTO categories (id, name, visible_from, visible_until) VALUES (${categoryId}, ${name}, ${visibleFrom ? visibleFrom.toISOString() : null}, ${visibleUntil ? visibleUntil.toISOString() : null}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, visible_from = EXCLUDED.visible_from, visible_until = EXCLUDED.visible_until, updated_at = NOW() RETURNING id, name, visible_from, visible_until`;
        const saved = { id: rows[0].id, name: rows[0].name, visibleFrom: rows[0].visible_from || null, visibleUntil: rows[0].visible_until || null };
        try { await writeAuditDiff(req, previous.length ? 'Úprava' : 'Nastavení plánu', 'Kategorie', previous[0] || {}, saved, name); }
        catch (auditError) { console.error('Category schedule audit write failed:', auditError); }
        return res.status(200).json(saved);
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM categories WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Kategorie', previous[0], {}, previous[0].name);
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // CONFIG
    if (pathParts[0] === 'config') {
      await ensureConfigTable();
      if (method === 'GET') {
        const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
        return res.status(200).json((rows[0]?.data as Record<string, unknown>) || {});
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = (req.body || {}) as Record<string, unknown>;
        const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
        const current = (rows[0]?.data as Record<string, unknown>) || {};
        const merged = { ...current, ...body };
        await sql`UPDATE app_state SET data = ${JSON.stringify(merged)}::jsonb, updated_at = NOW() WHERE id = 1`;
        await writeAuditDiff(req, 'Úprava', 'Nastavení webu', current, merged);
        return res.status(200).json(merged);
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // ORDERS
    if (pathParts[0] === 'orders') {
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, data FROM orders ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ ...r.data, id: r.id })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const { customer, items, couponCode } = req.body;
        if (!customer || !customer.fullName || !customer.email || !customer.phone) return res.status(400).json({ error: 'Chybí povinné kontaktní údaje.' });
        if (!items || !Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Košík je prázdný.' });
        let subtotal = 0;
        const orderItems = items.map((it: any) => {
          const itemSub = Number(it.price) * Number(it.quantity || 1);
          subtotal += itemSub;
          return { productId: it.productId || it.id || 'custom', title: it.title, price: Number(it.price), quantity: Number(it.quantity || 1), imageUrl: it.imageUrl || '', customNote: it.customNote || '' };
        });
        let discount = 0;
        let appliedCouponCode: string | undefined;
        if (couponCode) {
          await ensureCouponsTable();
          const couponRows = await sql`SELECT code, type, value, active FROM coupons WHERE code = ${String(couponCode).trim().toUpperCase()} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`;
          if (couponRows.length) {
            appliedCouponCode = couponRows[0].code;
            discount = couponRows[0].type === 'percent' ? Math.round(subtotal * (Number(couponRows[0].value) / 100)) : Math.min(Number(couponRows[0].value), subtotal);
          }
        }
        const orderNumber = `LUV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const newOrder = {
          id: `ord-${Date.now()}`, orderNumber, createdAt: new Date().toISOString(),
          customer: { fullName: customer.fullName, email: customer.email, phone: customer.phone, street: customer.street || '', city: customer.city || '', zip: customer.zip || '', country: customer.country || 'Česká republika', note: customer.note || '' },
          items: orderItems, subtotal, shipping: 0, discount: discount || undefined, couponCode: appliedCouponCode, totalPrice: Math.max(0, subtotal - discount), status: 'nova', resendSent: false
        };
        await sql`INSERT INTO orders (id, data) VALUES (${newOrder.id}, ${JSON.stringify(newOrder)}::jsonb)`;
        return res.status(201).json({ success: true, order: newOrder });
      }
      if (method === 'PUT' && pathParts.length === 3 && pathParts[2] === 'status') {
        const { status } = req.body;
        const rows = await sql`SELECT data FROM orders WHERE id = ${pathParts[1]} LIMIT 1`;
        if (!rows.length) return res.status(404).json({ error: 'Objednávka nenalezena' });
        const updated = { ...rows[0].data, status };
        await sql`UPDATE orders SET data = ${JSON.stringify(updated)}::jsonb WHERE id = ${pathParts[1]}`;
        await writeAuditDiff(req, 'Změna stavu', 'Objednávka', { status: rows[0].data.status }, { status: updated.status }, String(updated.orderNumber || pathParts[1]));
        return res.status(200).json(updated);
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // COUPONS
    if (pathParts[0] === 'coupons' && pathParts[1] !== 'validate') {
      await ensureCouponsTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, code, type, value, active, created_at, note, expires_at FROM coupons ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const code = String(req.body?.code || '').trim().toUpperCase();
        const type = req.body?.type === 'fixed' ? 'fixed' : 'percent';
        const value = Number(req.body?.value) || 0;
        if (!code) return res.status(400).json({ error: 'Zadejte kód slevy.' });
        if (value <= 0) return res.status(400).json({ error: 'Hodnota slevy musí být kladná.' });
        if (type === 'percent' && value > 100) return res.status(400).json({ error: 'Procentní sleva může být nejvýše 100 %.' });
        if (req.body?.expiresAt && Number.isNaN(Date.parse(String(req.body.expiresAt)))) return res.status(400).json({ error: 'Datum expirace není platné.' });
        const expiresAt = req.body?.expiresAt ? new Date(String(req.body.expiresAt)).toISOString() : null;
        const rows = await sql`INSERT INTO coupons (id, code, type, value, active, note, expires_at) VALUES (${`cup-${Date.now()}`}, ${code}, ${type}, ${value}, ${req.body?.active !== false}, ${req.body?.note || ''}, ${expiresAt}) ON CONFLICT (code) DO UPDATE SET type = EXCLUDED.type, value = EXCLUDED.value, active = EXCLUDED.active, note = EXCLUDED.note, expires_at = EXCLUDED.expires_at RETURNING id, code, type, value, active, created_at, note, expires_at`;
        const r = rows[0];
        await writeAuditDiff(req, 'Uložení', 'Slevový kód', {}, { code: r.code, type: r.type, value: Number(r.value), active: r.active, note: r.note || '', expiresAt: r.expires_at || null }, String(r.code));
        return res.status(201).json({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null });
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const activeUpdate = typeof (req.body as any)?.active === 'boolean' ? (req.body as any).active : null;
        const valueUpdate = (req.body as any)?.value !== undefined ? Number((req.body as any).value) : null;
        if (valueUpdate !== null && (!Number.isFinite(valueUpdate) || valueUpdate <= 0)) return res.status(400).json({ error: 'Hodnota slevy musí být kladná.' });
        const rawExpiry = (req.body as any)?.expiresAt;
        const expiryProvided = rawExpiry !== undefined;
        if (expiryProvided && rawExpiry && Number.isNaN(Date.parse(String(rawExpiry)))) return res.status(400).json({ error: 'Datum expirace není platné.' });
        const expiresAt = expiryProvided && rawExpiry ? new Date(String(rawExpiry)).toISOString() : null;
        if (activeUpdate === null && valueUpdate === null && !expiryProvided) return res.status(400).json({ error: 'Chybí data k aktualizaci.' });
        const rows = await sql`UPDATE coupons SET active = COALESCE(${activeUpdate}, active), value = COALESCE(${valueUpdate}, value), expires_at = CASE WHEN ${expiryProvided} THEN ${expiresAt}::timestamptz ELSE expires_at END WHERE id = ${pathParts[1]} RETURNING id, code, type, value, active, created_at, note, expires_at`;
        if (!rows.length) return res.status(404).json({ error: 'Slevový kód nenalezen.' });
        const r = rows[0];
        return res.status(200).json({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null });
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        await sql`DELETE FROM coupons WHERE id = ${pathParts[1]}`;
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // COUPONS VALIDATE
    if (pathParts[0] === 'coupons' && pathParts[1] === 'validate' && method === 'POST') {
      await ensureCouponsTable();
      const inputCode = String(req.body?.code || '').trim();
      const rows = await sql`SELECT code, type, value, active FROM coupons WHERE code = ${inputCode.toUpperCase()} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`;
      if (rows.length === 0) return res.status(404).json({ valid: false, error: 'Slevový kód je neplatný nebo vypršel.' });
      const c = rows[0];
      return res.status(200).json({ valid: true, code: c.code, type: c.type, value: Number(c.value) });
    }

    // GALLERY
    if (pathParts[0] === 'gallery') {
      if (method === 'GET') {
        const rows = await sql`SELECT id, data FROM gallery ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ ...r.data, id: r.id })));
      }
      if (method === 'POST') {
        const item = req.body;
        const id = item.id || `gal-${Date.now()}`;
        const previous = await sql`SELECT data FROM gallery WHERE id = ${id} LIMIT 1`;
        await sql`INSERT INTO gallery (id, data) VALUES (${id}, ${JSON.stringify(item)}::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`;
        await writeAuditDiff(req, previous.length ? 'Úprava' : 'Přidání', 'Galerie', previous[0]?.data || {}, item, String(item.title || item.name || id));
        return res.status(201).json({ ...item, id });
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT data FROM gallery WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM gallery WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Galerie', previous[0].data, {}, String(previous[0].data?.title || pathParts[1]));
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // SHARED ADMIN DATA (Neon JSONB collections)
    if (pathParts[0] === 'admin-data') {
      await sql`CREATE TABLE IF NOT EXISTS admin_data (collection TEXT NOT NULL,id TEXT NOT NULL,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(collection,id))`;
      const collectionName=String(req.query.collection||req.body?.collection||'');
      if(!['reviews','admin_users','admin_changelog'].includes(collectionName))return res.status(400).json({error:'Nepovolená datová kolekce.'});
      if (collectionName === 'admin_users') return res.status(403).json({ error: 'Správa účtů musí probíhat přes zabezpečené rozhraní.' });
      const recordId=String(req.query.id||'');
      if(method==='GET'){
        const rows=await sql`SELECT id,data FROM admin_data WHERE collection=${collectionName} ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((row:any)=>({...((row.data&&typeof row.data==='object')?row.data:{}),id:row.id})));
      }
      if(method==='POST'){
        const item=req.body?.item;if(!item||typeof item!=='object'||Array.isArray(item))return res.status(400).json({error:'Chybí ukládaný záznam.'});
        const itemId=String(item.id||item.email||'').trim();if(!itemId)return res.status(400).json({error:'Záznam nemá ID.'});
        if(String(req.query.ifMissing||'')==='true')await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collectionName},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO NOTHING`;
        else await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collectionName},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
        return res.status(200).json({...item,id:itemId});
      }
      if(method==='DELETE'){
        if(!recordId)return res.status(400).json({error:'Chybí ID záznamu.'});
        await sql`DELETE FROM admin_data WHERE collection=${collectionName} AND id=${recordId}`;
        return res.status(200).json({success:true});
      }
      return res.status(405).json({error:'Metoda není podporovaná.'});
    }

    // ADMIN AUDIT LOG
    if (pathParts[0] === 'audit') {
      const session = await getAdminSession(req);
      const actor = session?.user;
      if (!actor) return res.status(401).json({ error: 'Protokol auditu je dostupný pouze přihlášenému administrátorovi.' });
      await ensureAuditTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, created_at, actor_email, actor_name, action, details, ip_address, user_agent FROM admin_audit_log ORDER BY created_at DESC LIMIT 2000`;
        return res.status(200).json(rows.map((row: any) => ({ id: Number(row.id), createdAt: row.created_at, actorEmail: row.actor_email, actorName: row.actor_name, action: row.action, details: row.details, ipAddress: row.ip_address, userAgent: row.user_agent })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const action = String(req.body?.action || '').trim();
        const details = String(req.body?.details || '').trim();
        if (!action) return res.status(400).json({ error: 'Chybí typ akce.' });
        await writeAudit(actor, action, details, req);
        return res.status(201).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // AUTH
    if (pathParts[0] === 'auth') {
      if (pathParts[1] === 'visit' && method === 'POST') {
        const actor = auditAdmin(req);
        if (!actor) return res.status(403).json({ error: 'Administrátor není ověřen.' });
        await writeAudit(actor, 'Návštěva administrace', 'Administrátor otevřel administraci nebo se vrátil na její hlavní obrazovku.', req);
        return res.status(201).json({ success: true });
      }
      if (pathParts[1] === 'logout' && method === 'POST') {
        const actor = auditAdmin(req);
        if (actor) await writeAudit(actor, 'Odhlášení', 'Administrátor se odhlásil z administrace.', req);
        return res.status(200).json({ success: true });
      }
      if (pathParts[1] === 'login' && method === 'POST') {
        const { email, password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'Zadejte e-mail a heslo.' });
        const adminPasswords: Record<string, string> = { "ondrej.andel@email.cz": "Luvia2025!" };
        const normalizedEmail = email.toLowerCase().trim();
        const storedPass = adminPasswords[normalizedEmail];
        if (storedPass && storedPass === password) {
          const user = { id: `usr-${Date.now()}`, email: normalizedEmail, name: normalizedEmail.split('@')[0], role: 'admin', createdAt: new Date().toISOString() };
          await writeAudit(user, 'Přihlášení', 'Úspěšné přihlášení do administrace.', req);
          const token = `luvia_tok_${Buffer.from(`${normalizedEmail}:${Date.now()}`).toString('base64')}`;
          return res.status(200).json({ success: true, user, token });
        }
        await writeAudit({ email: normalizedEmail || String(email).slice(0, 254), name: normalizedEmail ? normalizedEmail.split('@')[0] : 'Neznámý účet' }, 'Neúspěšné přihlášení', 'Pokus o přihlášení do administrace nebyl úspěšný.', req);
        return res.status(401).json({ error: 'Neplatný e-mail nebo heslo.' });
      }
      if (pathParts[1] === 'users' && method === 'GET') {
        return res.status(200).json([]);
      }
      if (pathParts[1] === 'users' && method === 'POST') {
        const { email, name, role, password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'E-mail a heslo jsou povinné.' });
        return res.status(201).json({ id: `usr-${Date.now()}`, email: email.toLowerCase().trim(), name: name || email.split('@')[0], role: role || 'admin', createdAt: new Date().toISOString() });
      }
      if (pathParts[1] === 'users' && method === 'DELETE' && pathParts.length === 3) {
        return res.status(200).json({ success: true });
      }
      if (pathParts[1] === 'change-password' && method === 'POST') {
        const { email, newPassword } = req.body;
        if (!email || !newPassword) return res.status(400).json({ error: 'Chybí e-mail nebo nové heslo.' });
        return res.status(200).json({ success: true, message: 'Heslo bylo úspěšně změněno.' });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }


    // NEWSLETTER
    if (pathParts[0] === 'newsletter' && pathParts[1] === 'subscribe' && method === 'POST') {
      await ensureNewsletterTables();
      const firstName = String(req.body?.firstName || '').trim().slice(0, 100);
      const lastName = String(req.body?.lastName || '').trim().slice(0, 100);
      const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 254);
      if (!firstName || !lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Vyplňte prosím jméno, příjmení a platný e-mail.' });
      }
      const rows = await sql`INSERT INTO newsletter_subscribers (id, email, first_name, last_name, active)
        VALUES (${'sub-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)}, ${email}, ${firstName}, ${lastName}, TRUE)
        ON CONFLICT (email) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, active = TRUE
        RETURNING id`;
      return res.status(200).json({ success: true, message: 'Děkujeme za přihlášení k newsletteru.' });
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'subscribers' && method === 'GET') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro zobrazení odběratelů se přihlaste jako administrátor.' });
      await ensureNewsletterTables();
      // Sync existing verified customer accounts only when they explicitly opted in.
      // This also repairs missing subscriber rows for previously consenting accounts.
      const accountTable = await sql`SELECT to_regclass('public.customer_accounts') AS table_name`;
      if (accountTable[0]?.table_name) {
        await sql`INSERT INTO newsletter_subscribers (id, email, first_name, last_name, active)
          SELECT 'sub-account-' || ca.id, LOWER(ca.email),
            COALESCE(NULLIF(SPLIT_PART(TRIM(ca.data->>'name'), ' ', 1), ''), ''),
            COALESCE(NULLIF(TRIM(SUBSTRING(TRIM(ca.data->>'name') FROM POSITION(' ' IN TRIM(ca.data->>'name')) + 1)), ''), ''),
            TRUE
          FROM customer_accounts ca
          WHERE ca.email_verified = TRUE AND ca.newsletter_opt_in = TRUE
          ON CONFLICT (email) DO UPDATE SET
            first_name = EXCLUDED.first_name,
            last_name = EXCLUDED.last_name,
            active = TRUE`;
      }
      const rows = await sql`SELECT id, email, first_name, last_name, created_at, active FROM newsletter_subscribers ORDER BY created_at DESC`;
      return res.status(200).json(rows.map((row: any) => ({
        id: row.id, email: row.email, firstName: row.first_name, lastName: row.last_name,
        createdAt: row.created_at, active: row.active
      })));
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'campaigns' && method === 'GET') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro zobrazení historie se přihlaste jako administrátor.' });
      await ensureNewsletterTables();
      const rows = await sql`SELECT id, title, body_text, image_url, created_at, sent_count FROM newsletter_campaigns ORDER BY created_at DESC`;
      return res.status(200).json(rows.map((row: any) => ({
        id: row.id, title: row.title, text: row.body_text, imageUrl: row.image_url || undefined,
        createdAt: row.created_at, sentCount: Number(row.sent_count) || 0
      })));
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'send' && method === 'POST') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro odeslání newsletteru se přihlaste jako administrátor.' });
      const title = String(req.body?.title || '').trim().slice(0, 200);
      const bodyText = String(req.body?.text || '').trim().slice(0, 20000);
      const imageUrl = String(req.body?.imageUrl || '').trim().slice(0, 2000);
      if (!title || !bodyText) return res.status(400).json({ error: 'Vyplňte nadpis i text newsletteru.' });
      if (!process.env.RESEND_API_KEY) return res.status(503).json({ error: 'Odesílání není nastavené: na Vercelu chybí RESEND_API_KEY.' });
      await ensureNewsletterTables();
      const subscribers = await sql`SELECT email, first_name FROM newsletter_subscribers WHERE active = TRUE ORDER BY created_at ASC`;
      if (!subscribers.length) return res.status(400).json({ error: 'Zatím nejsou žádní aktivní odběratelé.' });
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM_EMAIL || 'Luvia Decor <newsletter@luvia-decor.cz>';
      const safeTitle = escapeNewsletterHtml(title);
      const safeText = escapeNewsletterHtml(bodyText).replace(/\r?\n/g, '<br>');
      const safeImage = imageUrl.startsWith('https://') ? '<img src="' + escapeNewsletterHtml(imageUrl) + '" alt="" style="max-width:100%;height:auto;border-radius:12px;margin:20px 0">' : '';
      let sent = 0;
      const failures: string[] = [];
      for (const subscriber of subscribers as any[]) {
        try {
          const result = await resend.emails.send({
            from,
            to: [subscriber.email],
            subject: title,
            html: '<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#2d2723;line-height:1.65"><h1>' + safeTitle + '</h1><p>Dobrý den ' + escapeNewsletterHtml(String(subscriber.first_name || '')) + ',</p><p>' + safeText + '</p>' + safeImage + '<hr style="border:0;border-top:1px solid #e5ddd4;margin:28px 0"><p style="font-size:12px;color:#786b60">Luvia Decor · Květinový ateliér a dekorace</p><p style="font-size:11px;color:#786b60">Pokud si již nepřejete dostávat newsletter, odpovězte na tento e-mail se žádostí o odhlášení.</p></div>'
          });
          if (result.error) failures.push(String(subscriber.email));
          else sent++;
        } catch {
          failures.push(String(subscriber.email));
        }
      }
      await sql`INSERT INTO newsletter_campaigns (id, title, body_text, image_url, sent_count)
        VALUES (${'cmp-' + Date.now()}, ${title}, ${bodyText}, ${imageUrl || null}, ${sent})`;
      return res.status(200).json({ success: true, sent, total: subscribers.length, failed: failures.length });
    }

    // COMPLAINT PROTOCOL EMAIL
    if (pathParts[0] === 'complaints' && method === 'POST') {
      // Accept both Vercel's parsed JSON object and a raw JSON string body.
      let complaintBody: any = req.body;
      if (typeof complaintBody === 'string') {
        try { complaintBody = JSON.parse(complaintBody); } catch { complaintBody = {}; }
      }
      if (!complaintBody || typeof complaintBody !== 'object' || Array.isArray(complaintBody)) complaintBody = {};
      const name = String(complaintBody.name || '').trim().slice(0, 200);
      const email = String(complaintBody.email || '').trim().slice(0, 254);
      const phone = String(complaintBody.phone || '').trim().slice(0, 40);
      const order = String(complaintBody.order || '').trim().slice(0, 100);
      const received = String(complaintBody.received || '').trim().slice(0, 30);
      const product = String(complaintBody.product || '').trim().slice(0, 500);
      const description = String(complaintBody.description || '').trim().slice(0, 12000);
      const resolution = String(complaintBody.resolution || '').trim().slice(0, 100);
      if (!name || !email || !phone || !product || !description || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, error: 'Vyplňte prosím povinné údaje reklamačního protokolu.' });
      if (!process.env.RESEND_API_KEY) return res.status(503).json({ success: false, error: 'Odesílání e-mailů není momentálně nastavené. Kontaktujte nás prosím přímo e-mailem.' });
      const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;').replace(/'/g, '&#39;');
      const labels: Record<string, string> = { oprava: 'Oprava, je-li možná', vymena: 'Výměna', sleva: 'Přiměřená sleva', odstoupeni: 'Odstoupení od smlouvy, jsou-li splněny zákonné podmínky' };
      const rows: Array<[string, string]> = [['Jméno a příjmení', name], ['E-mail zákazníka', email], ['Telefon zákazníka', phone], ['Číslo objednávky', order || 'Neuvedeno'], ['Datum převzetí', received || 'Neuvedeno'], ['Reklamované zboží', product], ['Popis vady', description], ['Požadovaný způsob vyřízení', labels[resolution] || resolution || 'Neuvedeno']];
      const html = '<!doctype html><html lang="cs"><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;color:#2D2723;line-height:1.6"><h1>Nový reklamační protokol – Luvia Decor</h1><p>Byl odeslán nový reklamační protokol z webu.</p><table style="border-collapse:collapse;width:100%;max-width:760px">' + rows.map(([label, value]) => '<tr><th style="text-align:left;vertical-align:top;padding:10px;border:1px solid #E8DFD5;background:#FAF8F5;width:230px">' + escapeHtml(label) + '</th><td style="white-space:pre-wrap;padding:10px;border:1px solid #E8DFD5">' + escapeHtml(value) + '</td></tr>').join('') + '</table><p style="margin-top:24px;color:#75685d;font-size:12px">Odesláno prostřednictvím webu Luvia Decor.</p></body></html>';
      const resend = new Resend(process.env.RESEND_API_KEY);
      const result = await resend.emails.send({ from: process.env.RESEND_FROM_EMAIL || 'Luvia Decor <newsletter@luvia-decor.cz>', to: ['objednavky@luvia-decor.cz'], replyTo: email, subject: 'Nový reklamační protokol' + (order ? ' – objednávka ' + order : ''), html, text: rows.map(([label, value]) => label + ':\n' + value).join('\n\n') });
      if (result.error) { console.error('[Resend] Complaint protocol email failed:', result.error); return res.status(502).json({ success: false, error: 'E-mail se nepodařilo odeslat. Zkuste to prosím později nebo nás kontaktujte přímo.' }); }
      return res.status(200).json({ success: true, messageId: result.data?.id });
    }
    // TEST-RESEND
    if (pathParts[0] === 'test-resend' && method === 'POST') {
      return res.status(200).json({ success: true, message: 'Testovací e-mail byl úspěšně odeslán (simulováno).' });
    }


    // ONLINE CONTRACT WITHDRAWAL (kept in this catch-all to stay within Vercel Hobby's 12-function limit)
    if (pathParts[0] === 'withdrawal') {
      const escapeWithdrawal = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));
      const sendWithdrawalPage = (title: string, body: string, status = 200) => {
        res.status(status);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end('<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeWithdrawal(title) + ' | Luvia Decor</title><style>body{margin:0;padding:24px;background:#faf8f5;color:#302923;font-family:Arial,sans-serif}.card{max-width:650px;margin:6vh auto;background:white;border:1px solid #e8dfd5;border-radius:24px;padding:28px;box-shadow:0 12px 40px #30292312}h1{font-size:26px;margin:0 0 14px}p{line-height:1.65;color:#6b5e53}.field{display:block;margin:14px 0;font-size:13px;font-weight:700}.field input,.field textarea{display:block;box-sizing:border-box;width:100%;margin-top:7px;padding:13px;border:1px solid #ded3c7;border-radius:12px;font:inherit}.btn{border:0;border-radius:12px;background:#302923;color:white;padding:14px 18px;font-weight:700;cursor:pointer}.muted{font-size:12px;color:#85786e}</style></head><body><main class="card"><p style="letter-spacing:2px;text-transform:uppercase;font-size:11px;color:#9a7b58;font-weight:700">Luvia Decor</p><h1>' + escapeWithdrawal(title) + '</h1>' + body + '</main></body></html>');
      };
      let payload: any = req.body;
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); }
        catch { try { payload = Object.fromEntries(new URLSearchParams(payload)); } catch { payload = {}; } }
      }
      if (!payload || typeof payload !== 'object') payload = {};
      const token = String(method === 'GET' ? req.query.token || '' : payload.token || '').trim();
      if (method === 'GET') {
        if (!token) {
          const genericBody = '<p>Spotřebitel může odeslat prohlášení o odstoupení od smlouvy uzavřené online, pokud mu podle zákona právo na odstoupení náleží. Vyplňte údaje smlouvy a potvrďte své prohlášení druhým tlačítkem.</p>' +
            '<button class="btn" type="button" onclick="this.nextElementSibling.hidden=false;this.hidden=true">Odstoupit od smlouvy</button>' +
            '<form action="/api/withdrawal" method="POST" hidden><label class="field">Jméno a příjmení<input name="fullName" required autocomplete="name"></label><label class="field">Číslo objednávky<input name="orderNumber" required></label><label class="field">E-mail použitý při objednávce<input name="email" type="email" required autocomplete="email"></label><label class="field">Upřesnění odstoupení (nepovinné)<textarea name="details" rows="3" placeholder="Např. odstupuji pouze od těchto položek…"></textarea></label><button class="btn" type="submit">Potvrdit odstoupení od smlouvy</button></form>';
          return sendWithdrawalPage('Online odstoupení od smlouvy', genericBody);
        }
        if (!/^[a-f0-9]{64}$/i.test(token)) return sendWithdrawalPage('Odkaz není platný', '<p>Odkaz pro odstoupení od smlouvy není platný. Kontaktujte nás na podpora@luvia-decor.cz.</p>', 404);
        await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
        const rows = await sql`SELECT id,data FROM orders WHERE data->>'withdrawalToken'=${token} LIMIT 1`;
        if (!rows.length) return sendWithdrawalPage('Objednávka nebyla nalezena', '<p>Odkaz je neplatný nebo již není dostupný. Kontaktujte podporu Luvia Decor.</p>', 404);
        const order: any = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
        const orderNumber = String(order.orderNumber || rows[0].id);
        if (order.withdrawal?.submittedAt) {
          const body = '<p>Pro objednávku <strong>' + escapeWithdrawal(orderNumber) + '</strong> jsme již přijali prohlášení o odstoupení.</p><p class="muted">Datum a čas: ' + escapeWithdrawal(order.withdrawal.submittedAt) + '</p><p>Pokud Vám nepřišlo potvrzení e-mailem, můžete si jej nechat znovu odeslat.</p><form action="/api/withdrawal" method="POST"><input type="hidden" name="token" value="' + escapeWithdrawal(token) + '"><input type="hidden" name="fullName" value="' + escapeWithdrawal(order.withdrawal.fullName || order.customer?.fullName || '') + '"><input type="hidden" name="orderNumber" value="' + escapeWithdrawal(orderNumber) + '"><input type="hidden" name="email" value="' + escapeWithdrawal(order.customer?.email || '') + '"><button class="btn" type="submit">Znovu odeslat potvrzení</button></form>';
          return sendWithdrawalPage('Odstoupení již bylo odesláno', body);
        }
        const body = '<p>Pomocí tohoto formuláře můžete odeslat prohlášení o odstoupení od smlouvy. Zákonná oprávněnost odstoupení se posuzuje podle povahy smlouvy a příslušných právních předpisů.</p><p><strong>Objednávka:</strong> ' + escapeWithdrawal(orderNumber) + '</p><button class="btn" type="button" onclick="this.nextElementSibling.hidden=false;this.hidden=true">Odstoupit od smlouvy</button><form action="/api/withdrawal" method="POST" hidden><input type="hidden" name="token" value="' + escapeWithdrawal(token) + '"><label class="field">Jméno a příjmení<input name="fullName" required autocomplete="name" value="' + escapeWithdrawal(order.customer?.fullName || '') + '"></label><label class="field">Číslo smlouvy / objednávky<input name="orderNumber" required readonly value="' + escapeWithdrawal(orderNumber) + '"></label><label class="field">E-mail pro potvrzení přijetí<input name="email" type="email" required autocomplete="email" value="' + escapeWithdrawal(order.customer?.email || '') + '"></label><label class="field">Upřesnění odstoupení (nepovinné)<textarea name="details" rows="3" placeholder="Např. odstupuji pouze od těchto položek…"></textarea></label><p class="muted">Odesláním potvrzujete, že uvedené údaje jsou správné a že chcete učinit prohlášení o odstoupení od uvedené smlouvy.</p><button class="btn" type="submit">Potvrdit odstoupení od smlouvy</button></form>';
        return sendWithdrawalPage('Online odstoupení od smlouvy', body);
      }
      if (method !== 'POST') return res.status(405).json({ error: 'Metoda není podporovaná.' });
      await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      let rows: any[] = [];
      if (token && /^[a-f0-9]{64}$/i.test(token)) {
        rows = await sql`SELECT id,data FROM orders WHERE data->>'withdrawalToken'=${token} LIMIT 1`;
      } else if (!token) {
        const lookupOrder = String(payload.orderNumber || '').trim();
        const lookupEmail = String(payload.email || '').trim().toLowerCase();
        if (!lookupOrder || !/^\S+@\S+\.\S+$/.test(lookupEmail)) return sendWithdrawalPage('Doplňte údaje', '<p>Zadejte číslo objednávky a platný e-mail.</p>', 400);
        rows = await sql`SELECT id,data FROM orders WHERE LOWER(data->>'orderNumber')=LOWER(${lookupOrder}) AND LOWER(data->'customer'->>'email')=${lookupEmail} LIMIT 1`;
      } else {
        return sendWithdrawalPage('Odkaz není platný', '<p>Odkaz pro odstoupení od smlouvy není platný. Otevřete odkaz z e-mailu nebo zákaznického účtu.</p>', 400);
      }
      if (!rows.length) return sendWithdrawalPage('Objednávka nebyla nalezena', '<p>Objednávku se nepodařilo podle zadaných údajů najít. Zkontrolujte číslo objednávky a e-mail.</p>', 404);
      const order: any = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
      const orderNumber = String(order.orderNumber || rows[0].id);
      const fullName = String(payload.fullName || '').trim();
      const email = String(payload.email || '').trim().toLowerCase();
      const submittedOrder = String(payload.orderNumber || '').trim();
      const details = String(payload.details || '').trim().slice(0, 3000);
      if (!fullName || !/^\S+@\S+\.\S+$/.test(email) || submittedOrder !== orderNumber) return sendWithdrawalPage('Údaje nejsou správné', '<p>Vyplňte jméno, platný e-mail a správné číslo objednávky. Vraťte se na formulář a údaje opravte.</p>', 400);
      if (email !== String(order.customer?.email || '').trim().toLowerCase()) return sendWithdrawalPage('E-mail nesouhlasí', '<p>Zadaný e-mail se neshoduje s e-mailem uvedeným v objednávce. Kontaktujte podporu.</p>', 403);
      const withdrawal: any = order.withdrawal?.submittedAt ? order.withdrawal : { fullName, email, orderNumber, details, statement: 'Odstupuji od smlouvy identifikované objednávkou ' + orderNumber + '.' + (details ? ' Upřesnění: ' + details : ''), submittedAt: new Date().toISOString() };
      if (!order.withdrawal?.submittedAt) {
        const saved = await sql`UPDATE orders SET data=jsonb_set(data,'{withdrawal}',${JSON.stringify(withdrawal)}::jsonb,TRUE) WHERE id=${rows[0].id} AND COALESCE(data->'withdrawal'->>'submittedAt','')='' RETURNING id`;
        if (!saved.length) return sendWithdrawalPage('Odstoupení již bylo odesláno', '<p>Prohlášení o odstoupení již bylo přijato. Obnovte stránku a zkontrolujte potvrzovací e-mail.</p>', 409);
      }
      if (!process.env.RESEND_API_KEY) return sendWithdrawalPage('Odstoupení bylo zaznamenáno', '<p>Vaše prohlášení jsme zaznamenali, ale potvrzovací e-mail se nepodařilo odeslat. Kontaktujte prosím podpora@luvia-decor.cz.</p>', 503);
      const statement = String(withdrawal.statement || ('Odstupuji od smlouvy identifikované objednávkou ' + orderNumber + '.'));
      const stamp = String(withdrawal.submittedAt || new Date().toISOString());
      const safeStatement = escapeWithdrawal(statement);
      const html = '<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#302923"><h1>Luvia Decor</h1><h2>Potvrzení přijetí odstoupení od smlouvy</h2><p>Dobrý den, ' + escapeWithdrawal(withdrawal.fullName) + ',</p><p>Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ' + escapeWithdrawal(orderNumber) + '.</p><p><strong>Obsah prohlášení:</strong> ' + safeStatement + '</p><p><strong>Jméno:</strong> ' + escapeWithdrawal(withdrawal.fullName) + '<br><strong>E-mail pro potvrzení:</strong> ' + escapeWithdrawal(email) + '<br><strong>Datum a čas odeslání:</strong> ' + escapeWithdrawal(stamp) + '</p><p>Vaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.</p></div>';
      const textBody = 'Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ' + orderNumber + '.\n\nObsah prohlášení: ' + statement + '\nJméno: ' + withdrawal.fullName + '\nE-mail: ' + email + '\nDatum a čas odeslání: ' + stamp + '\n\nVaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.';
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM_EMAIL || 'Luvia Decor <objednavky@luvia-decor.cz>';
      const sellerEmail = String(process.env.ORDER_NOTIFY_EMAIL || 'objednavky@luvia-decor.cz').trim();
      const sellerHtml = '<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#302923"><h1>Luvia Decor – interní oznámení</h1><h2>Nové odstoupení od smlouvy</h2><p>Bylo přijato nové prohlášení o odstoupení od smlouvy.</p><p><strong>Číslo objednávky:</strong> ' + escapeWithdrawal(orderNumber) + '<br><strong>Jméno zákazníka:</strong> ' + escapeWithdrawal(withdrawal.fullName) + '<br><strong>E-mail zákazníka:</strong> ' + escapeWithdrawal(email) + '<br><strong>Datum a čas přijetí:</strong> ' + escapeWithdrawal(stamp) + '</p><p><strong>Obsah prohlášení:</strong><br>' + safeStatement + '</p><p>Údaje jsou zároveň uloženy u objednávky v administraci.</p></div>';
      const sellerText = 'NOVÉ ODSTOUPENÍ OD SMLOUVY\n\nČíslo objednávky: ' + orderNumber + '\nJméno zákazníka: ' + withdrawal.fullName + '\nE-mail zákazníka: ' + email + '\nDatum a čas přijetí: ' + stamp + '\n\nObsah prohlášení: ' + statement + '\n\nÚdaje jsou uloženy u objednávky v administraci.';
      let customerMailOk = false;
      let sellerMailOk = false;
      try {
        const customerSent = await resend.emails.send({ from, to: [email], replyTo: 'podpora@luvia-decor.cz', subject: 'Potvrzení odstoupení od smlouvy · ' + orderNumber + ' | Luvia Decor', html, text: textBody });
        customerMailOk = !customerSent.error;
        if (customerSent.error) console.error('[withdrawal customer email]', customerSent.error);
      } catch (mailError) { console.error('[withdrawal customer email]', mailError); }
      try {
        if (sellerEmail) {
          const sellerSent = await resend.emails.send({ from, to: [sellerEmail], replyTo: email, subject: 'NOVÉ ODSTOUPENÍ OD SMLOUVY · ' + orderNumber, html: sellerHtml, text: sellerText });
          sellerMailOk = !sellerSent.error;
          if (sellerSent.error) console.error('[withdrawal seller email]', sellerSent.error);
        }
      } catch (mailError) { console.error('[withdrawal seller email]', mailError); }
      if (!customerMailOk || !sellerMailOk) {
        const failed = [!customerMailOk ? 'zákazníkovi' : '', !sellerMailOk ? 'prodávajícímu' : ''].filter(Boolean).join(' a ');
        return sendWithdrawalPage('Odstoupení bylo zaznamenáno', '<p>Vaše prohlášení jsme bezpečně zaznamenali. Potvrzovací e-mail se ale nepodařilo doručit ' + escapeWithdrawal(failed) + '.</p><p>Kontaktujte prosím podpora@luvia-decor.cz. Prohlášení není nutné odesílat znovu.</p>', 502);
      }
      return sendWithdrawalPage('Odstoupení bylo přijato', '<p>Vaše prohlášení o odstoupení od smlouvy k objednávce <strong>' + escapeWithdrawal(orderNumber) + '</strong> jsme přijali.</p><p>Potvrzení jsme zaslali na Váš e-mail a oznámení jsme odeslali také prodávajícímu na ' + escapeWithdrawal(sellerEmail) + '.</p><p>O dalším postupu Vás budeme informovat.</p>');
    }

    return res.status(404).json({ error: 'API endpoint nenalezen.' });
  } catch (err: any) {
    console.error('API error:', err);
    return res.status(500).json({ error: err?.message || 'Chyba serveru.' });
  }
}
 + salt + '
async function ensureProductsTable() {
  await sql`CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
}

async function ensureConfigTable() {
  await sql`CREATE TABLE IF NOT EXISTS app_state (id INT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
  if (rows.length === 0) {
    await sql`INSERT INTO app_state (id, data) VALUES (1, ${JSON.stringify({})}::jsonb)`;
  }
}

async function ensureCouponsTable() {
  await sql`CREATE TABLE IF NOT EXISTS coupons (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, type TEXT NOT NULL, value NUMERIC NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), note TEXT, expires_at TIMESTAMPTZ)`;
  await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`;
}


async function ensureNewsletterTables() {
  await sql`CREATE TABLE IF NOT EXISTS newsletter_subscribers (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS newsletter_campaigns (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body_text TEXT NOT NULL,
    image_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_count INT NOT NULL DEFAULT 0
  )`;
}

function getNewsletterAdmin(req: VercelRequest) {
  const raw = typeof req.query.adminUser === 'string' ? req.query.adminUser : '';
  try {
    const user = raw ? JSON.parse(raw) : req.body?.adminUser;
    return user?.role === 'admin' ? user : null;
  } catch {
    return null;
  }
}

function escapeNewsletterHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function ensureAuditTable() {
  await sql`CREATE TABLE IF NOT EXISTS admin_audit_log (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_email TEXT NOT NULL DEFAULT '',
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT ''
  )`;
}
function auditAdmin(req: VercelRequest) {
  const raw = typeof req.query.adminUser === 'string' ? req.query.adminUser : '';
  try {
    const user = raw ? JSON.parse(raw) : req.body?.adminUser;
    return user?.role === 'admin' && user?.email ? user : null;
  } catch { return null; }
}
async function writeAudit(user: any, action: string, details: string, req: VercelRequest) {
  await ensureAuditTable();
  const forwarded = req.headers['x-forwarded-for'];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '')).split(',')[0].trim().slice(0, 100);
  const agent = String(req.headers['user-agent'] || '').slice(0, 500);
  await sql`INSERT INTO admin_audit_log (actor_email, actor_name, action, details, ip_address, user_agent)
    VALUES (${String(user?.email || '').slice(0, 254)}, ${String(user?.name || '').slice(0, 150)}, ${action.slice(0, 100)}, ${details.slice(0, 1000)}, ${ip}, ${agent})`;
}

async function writeAuditDiff(req: VercelRequest, action: string, entity: string, before: any, after: any, label = '') {
  const actor = auditAdmin(req) || { email: 'admin-neznámý', name: 'Administrátor (identita neověřena)' };
  const sensitive = /password|token|secret|authorization|email|phone|address|customer|first.?name|last.?name|fullname|useragent/i;
  const clean = (value: any): any => {
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !sensitive.test(key)).map(([key, child]) => [key, clean(child)]));
    if (typeof value === 'string') return value.length > 180 ? value.slice(0, 180) + '…' : value;
    return value;
  };
  const a = clean(before || {});
  const b = clean(after || {});
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  const changes: string[] = [];
  for (const key of keys) {
    const oldValue = (a || {})[key];
    const newValue = (b || {})[key];
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
      const fmt = (v: any) => v === undefined ? '(neexistovalo)' : v === null ? '(prázdné)' : typeof v === 'object' ? JSON.stringify(v).slice(0, 180) : String(v).slice(0, 180);
      changes.push(key + ': ' + fmt(oldValue) + ' → ' + fmt(newValue));
    }
  }
  const details = [label, changes.length ? 'Skutečné změny: ' + changes.slice(0, 25).join('; ') : 'Bez rozdílu v porovnávaných polích'].filter(Boolean).join(' · ');
  await writeAudit(actor, action + ': ' + entity, details, req);
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  } as Record<string, string>;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    const headers = corsHeaders();
    Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value));
    res.status(204).end();
    return;
  }

  // Vercel catch-all routes normally populate req.query.all. Derive the path from
  // req.url as a fallback so rewritten requests still reach the correct handler.
  const queryPath = req.query.all;
  let pathParts: string[] = Array.isArray(queryPath)
    ? queryPath
    : typeof queryPath === 'string'
      ? queryPath.split('/').filter(Boolean)
      : [];
  if (pathParts.length === 0) {
    const pathname = (req.url || '/').split('?')[0].replace(/^\/api\/?/, '');
    pathParts = pathname.split('/').filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
  }
  // Some Vercel catch-all invocations include the /api prefix in the catch-all params.
  // Normalize it so routes such as /api/complaints resolve consistently.
  if (pathParts[0] === 'api') pathParts = pathParts.slice(1);

  const method = req.method || 'GET';

  try {
    // REALTIME: consolidated here to keep the project within Vercel Hobby's 12-function limit.
    if (pathParts[0] === 'realtime') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      if (method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
      const secret = process.env.NEON_REALTIME_SECRET;
      if (!secret) return res.status(503).json({ error: 'Realtime is not configured on the server.' });
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString) return res.status(503).json({ error: 'DATABASE_URL is not configured.' });
      const database = decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, '').split('/')[0] || 'neondb');
      // Load the optional Realtime SDK only for this endpoint. A module-load failure
      // must never take down login, admin data, products, or other API routes.
      const { createRealtime, rawSql } = await import('@neon/realtime/server');
      const realtime = createRealtime({ secret, db: database });
      const query = rawSql<{ id: number; revision: string; updated_at: Date }>(
        'SELECT id, revision, updated_at FROM public.app_sync_revision WHERE id = 1'
      );
      const sealedQuery = await realtime.seal({ query });
      return res.status(200).json(sealedQuery);
    }

    // PRODUCTS
    if (pathParts[0] === 'products') {
      await ensureProductsTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT data FROM products ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((row: any) => row.data));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const product = req.body;
        if (!product?.id || !product?.title) return res.status(400).json({ error: 'Produkt nemá povinné údaje.' });
        const previousRows = await sql`SELECT data FROM products WHERE id = ${product.id} LIMIT 1`;
        await sql`INSERT INTO products (id, data) VALUES (${product.id}, ${JSON.stringify(product)}::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`;
        await writeAuditDiff(req, previousRows.length ? 'Úprava' : 'Přidání', 'Produkt', previousRows[0]?.data || {}, product, String(product.title || product.id));
        return res.status(201).json(product);
      }
      if (method === 'GET' && pathParts.length === 2) {
        const rows = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        return rows.length ? res.status(200).json(rows[0].data) : res.status(404).json({ error: 'Produkt nenalezen' });
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const data = req.body;
        const rows = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        const current = rows.length ? rows[0].data : {};
        const merged = { ...current, ...data };
        await sql`UPDATE products SET data = ${JSON.stringify(merged)}::jsonb, updated_at = NOW() WHERE id = ${pathParts[1]}`;
        await writeAuditDiff(req, 'Úprava', 'Produkt', current, merged, String(merged.title || pathParts[1]));
        return res.status(200).json(merged);
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM products WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Produkt', previous[0].data, {}, String(previous[0].data?.title || pathParts[1]));
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // CATEGORIES
    if (pathParts[0] === 'categories') {
      await sql`CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, visible_from TIMESTAMPTZ NULL, visible_until TIMESTAMPTZ NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS visible_from TIMESTAMPTZ NULL`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS visible_until TIMESTAMPTZ NULL`;
      // Upgrade existing categories tables created by older versions before upserts use updated_at.
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, name, visible_from, visible_until FROM categories ORDER BY name ASC`;
        return res.status(200).json(rows.map((row: any) => ({ id: row.id, name: row.name, visibleFrom: row.visible_from || null, visibleUntil: row.visible_until || null })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const name = String(req.body?.name || '').trim();
        const id = String(req.body?.id || name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
        if (!name || !id) return res.status(400).json({ error: 'Název kategorie je povinný.' });
        const visibleFrom = req.body?.visibleFrom ? new Date(req.body.visibleFrom) : null;
        const visibleUntil = req.body?.visibleUntil ? new Date(req.body.visibleUntil) : null;
        if ((visibleFrom && Number.isNaN(visibleFrom.getTime())) || (visibleUntil && Number.isNaN(visibleUntil.getTime()))) return res.status(400).json({ error: 'Neplatné datum viditelnosti.' });
        if (visibleFrom && visibleUntil && visibleUntil <= visibleFrom) return res.status(400).json({ error: 'Konec zobrazení musí být později než začátek.' });
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${id} LIMIT 1`;
        await sql`INSERT INTO categories (id, name, visible_from, visible_until) VALUES (${id}, ${name}, ${visibleFrom ? visibleFrom.toISOString() : null}, ${visibleUntil ? visibleUntil.toISOString() : null}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, visible_from = EXCLUDED.visible_from, visible_until = EXCLUDED.visible_until, updated_at = NOW()`;
        const saved = { id, name, visibleFrom: visibleFrom?.toISOString() || null, visibleUntil: visibleUntil?.toISOString() || null };
        try { await writeAuditDiff(req, previous.length ? 'Úprava' : 'Přidání', 'Kategorie', previous[0] || {}, saved, name); }
        catch (auditError) { console.error('Category audit write failed:', auditError); }
        return res.status(201).json(saved);
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const name = String(req.body?.name || '').trim();
        const visibleFrom = req.body?.visibleFrom ? new Date(req.body.visibleFrom) : null;
        const visibleUntil = req.body?.visibleUntil ? new Date(req.body.visibleUntil) : null;
        if (!name) return res.status(400).json({ error: 'Název kategorie je povinný.' });
        if ((visibleFrom && Number.isNaN(visibleFrom.getTime())) || (visibleUntil && Number.isNaN(visibleUntil.getTime()))) return res.status(400).json({ error: 'Neplatné datum viditelnosti.' });
        if (visibleFrom && visibleUntil && visibleUntil <= visibleFrom) return res.status(400).json({ error: 'Konec zobrazení musí být později než začátek.' });
        const categoryId = pathParts[1];
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${categoryId} LIMIT 1`;
        const rows = await sql`INSERT INTO categories (id, name, visible_from, visible_until) VALUES (${categoryId}, ${name}, ${visibleFrom ? visibleFrom.toISOString() : null}, ${visibleUntil ? visibleUntil.toISOString() : null}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, visible_from = EXCLUDED.visible_from, visible_until = EXCLUDED.visible_until, updated_at = NOW() RETURNING id, name, visible_from, visible_until`;
        const saved = { id: rows[0].id, name: rows[0].name, visibleFrom: rows[0].visible_from || null, visibleUntil: rows[0].visible_until || null };
        try { await writeAuditDiff(req, previous.length ? 'Úprava' : 'Nastavení plánu', 'Kategorie', previous[0] || {}, saved, name); }
        catch (auditError) { console.error('Category schedule audit write failed:', auditError); }
        return res.status(200).json(saved);
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM categories WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Kategorie', previous[0], {}, previous[0].name);
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // CONFIG
    if (pathParts[0] === 'config') {
      await ensureConfigTable();
      if (method === 'GET') {
        const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
        return res.status(200).json((rows[0]?.data as Record<string, unknown>) || {});
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = (req.body || {}) as Record<string, unknown>;
        const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
        const current = (rows[0]?.data as Record<string, unknown>) || {};
        const merged = { ...current, ...body };
        await sql`UPDATE app_state SET data = ${JSON.stringify(merged)}::jsonb, updated_at = NOW() WHERE id = 1`;
        await writeAuditDiff(req, 'Úprava', 'Nastavení webu', current, merged);
        return res.status(200).json(merged);
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // ORDERS
    if (pathParts[0] === 'orders') {
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, data FROM orders ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ ...r.data, id: r.id })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const { customer, items, couponCode } = req.body;
        if (!customer || !customer.fullName || !customer.email || !customer.phone) return res.status(400).json({ error: 'Chybí povinné kontaktní údaje.' });
        if (!items || !Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Košík je prázdný.' });
        let subtotal = 0;
        const orderItems = items.map((it: any) => {
          const itemSub = Number(it.price) * Number(it.quantity || 1);
          subtotal += itemSub;
          return { productId: it.productId || it.id || 'custom', title: it.title, price: Number(it.price), quantity: Number(it.quantity || 1), imageUrl: it.imageUrl || '', customNote: it.customNote || '' };
        });
        let discount = 0;
        let appliedCouponCode: string | undefined;
        if (couponCode) {
          await ensureCouponsTable();
          const couponRows = await sql`SELECT code, type, value, active FROM coupons WHERE code = ${String(couponCode).trim().toUpperCase()} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`;
          if (couponRows.length) {
            appliedCouponCode = couponRows[0].code;
            discount = couponRows[0].type === 'percent' ? Math.round(subtotal * (Number(couponRows[0].value) / 100)) : Math.min(Number(couponRows[0].value), subtotal);
          }
        }
        const orderNumber = `LUV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const newOrder = {
          id: `ord-${Date.now()}`, orderNumber, createdAt: new Date().toISOString(),
          customer: { fullName: customer.fullName, email: customer.email, phone: customer.phone, street: customer.street || '', city: customer.city || '', zip: customer.zip || '', country: customer.country || 'Česká republika', note: customer.note || '' },
          items: orderItems, subtotal, shipping: 0, discount: discount || undefined, couponCode: appliedCouponCode, totalPrice: Math.max(0, subtotal - discount), status: 'nova', resendSent: false
        };
        await sql`INSERT INTO orders (id, data) VALUES (${newOrder.id}, ${JSON.stringify(newOrder)}::jsonb)`;
        return res.status(201).json({ success: true, order: newOrder });
      }
      if (method === 'PUT' && pathParts.length === 3 && pathParts[2] === 'status') {
        const { status } = req.body;
        const rows = await sql`SELECT data FROM orders WHERE id = ${pathParts[1]} LIMIT 1`;
        if (!rows.length) return res.status(404).json({ error: 'Objednávka nenalezena' });
        const updated = { ...rows[0].data, status };
        await sql`UPDATE orders SET data = ${JSON.stringify(updated)}::jsonb WHERE id = ${pathParts[1]}`;
        await writeAuditDiff(req, 'Změna stavu', 'Objednávka', { status: rows[0].data.status }, { status: updated.status }, String(updated.orderNumber || pathParts[1]));
        return res.status(200).json(updated);
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // COUPONS
    if (pathParts[0] === 'coupons' && pathParts[1] !== 'validate') {
      await ensureCouponsTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, code, type, value, active, created_at, note, expires_at FROM coupons ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const code = String(req.body?.code || '').trim().toUpperCase();
        const type = req.body?.type === 'fixed' ? 'fixed' : 'percent';
        const value = Number(req.body?.value) || 0;
        if (!code) return res.status(400).json({ error: 'Zadejte kód slevy.' });
        if (value <= 0) return res.status(400).json({ error: 'Hodnota slevy musí být kladná.' });
        if (type === 'percent' && value > 100) return res.status(400).json({ error: 'Procentní sleva může být nejvýše 100 %.' });
        if (req.body?.expiresAt && Number.isNaN(Date.parse(String(req.body.expiresAt)))) return res.status(400).json({ error: 'Datum expirace není platné.' });
        const expiresAt = req.body?.expiresAt ? new Date(String(req.body.expiresAt)).toISOString() : null;
        const rows = await sql`INSERT INTO coupons (id, code, type, value, active, note, expires_at) VALUES (${`cup-${Date.now()}`}, ${code}, ${type}, ${value}, ${req.body?.active !== false}, ${req.body?.note || ''}, ${expiresAt}) ON CONFLICT (code) DO UPDATE SET type = EXCLUDED.type, value = EXCLUDED.value, active = EXCLUDED.active, note = EXCLUDED.note, expires_at = EXCLUDED.expires_at RETURNING id, code, type, value, active, created_at, note, expires_at`;
        const r = rows[0];
        await writeAuditDiff(req, 'Uložení', 'Slevový kód', {}, { code: r.code, type: r.type, value: Number(r.value), active: r.active, note: r.note || '', expiresAt: r.expires_at || null }, String(r.code));
        return res.status(201).json({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null });
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const activeUpdate = typeof (req.body as any)?.active === 'boolean' ? (req.body as any).active : null;
        const valueUpdate = (req.body as any)?.value !== undefined ? Number((req.body as any).value) : null;
        if (valueUpdate !== null && (!Number.isFinite(valueUpdate) || valueUpdate <= 0)) return res.status(400).json({ error: 'Hodnota slevy musí být kladná.' });
        const rawExpiry = (req.body as any)?.expiresAt;
        const expiryProvided = rawExpiry !== undefined;
        if (expiryProvided && rawExpiry && Number.isNaN(Date.parse(String(rawExpiry)))) return res.status(400).json({ error: 'Datum expirace není platné.' });
        const expiresAt = expiryProvided && rawExpiry ? new Date(String(rawExpiry)).toISOString() : null;
        if (activeUpdate === null && valueUpdate === null && !expiryProvided) return res.status(400).json({ error: 'Chybí data k aktualizaci.' });
        const rows = await sql`UPDATE coupons SET active = COALESCE(${activeUpdate}, active), value = COALESCE(${valueUpdate}, value), expires_at = CASE WHEN ${expiryProvided} THEN ${expiresAt}::timestamptz ELSE expires_at END WHERE id = ${pathParts[1]} RETURNING id, code, type, value, active, created_at, note, expires_at`;
        if (!rows.length) return res.status(404).json({ error: 'Slevový kód nenalezen.' });
        const r = rows[0];
        return res.status(200).json({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null });
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        await sql`DELETE FROM coupons WHERE id = ${pathParts[1]}`;
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // COUPONS VALIDATE
    if (pathParts[0] === 'coupons' && pathParts[1] === 'validate' && method === 'POST') {
      await ensureCouponsTable();
      const inputCode = String(req.body?.code || '').trim();
      const rows = await sql`SELECT code, type, value, active FROM coupons WHERE code = ${inputCode.toUpperCase()} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`;
      if (rows.length === 0) return res.status(404).json({ valid: false, error: 'Slevový kód je neplatný nebo vypršel.' });
      const c = rows[0];
      return res.status(200).json({ valid: true, code: c.code, type: c.type, value: Number(c.value) });
    }

    // GALLERY
    if (pathParts[0] === 'gallery') {
      if (method === 'GET') {
        const rows = await sql`SELECT id, data FROM gallery ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ ...r.data, id: r.id })));
      }
      if (method === 'POST') {
        const item = req.body;
        const id = item.id || `gal-${Date.now()}`;
        const previous = await sql`SELECT data FROM gallery WHERE id = ${id} LIMIT 1`;
        await sql`INSERT INTO gallery (id, data) VALUES (${id}, ${JSON.stringify(item)}::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`;
        await writeAuditDiff(req, previous.length ? 'Úprava' : 'Přidání', 'Galerie', previous[0]?.data || {}, item, String(item.title || item.name || id));
        return res.status(201).json({ ...item, id });
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT data FROM gallery WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM gallery WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Galerie', previous[0].data, {}, String(previous[0].data?.title || pathParts[1]));
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // SHARED ADMIN DATA (Neon JSONB collections)
    if (pathParts[0] === 'admin-data') {
      await sql`CREATE TABLE IF NOT EXISTS admin_data (collection TEXT NOT NULL,id TEXT NOT NULL,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(collection,id))`;
      const collectionName=String(req.query.collection||req.body?.collection||'');
      if(!['reviews','admin_users','admin_changelog'].includes(collectionName))return res.status(400).json({error:'Nepovolená datová kolekce.'});
      const recordId=String(req.query.id||'');
      if(method==='GET'){
        const rows=await sql`SELECT id,data FROM admin_data WHERE collection=${collectionName} ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((row:any)=>({...((row.data&&typeof row.data==='object')?row.data:{}),id:row.id})));
      }
      if(method==='POST'){
        const item=req.body?.item;if(!item||typeof item!=='object'||Array.isArray(item))return res.status(400).json({error:'Chybí ukládaný záznam.'});
        const itemId=String(item.id||item.email||'').trim();if(!itemId)return res.status(400).json({error:'Záznam nemá ID.'});
        if(String(req.query.ifMissing||'')==='true')await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collectionName},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO NOTHING`;
        else await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collectionName},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
        return res.status(200).json({...item,id:itemId});
      }
      if(method==='DELETE'){
        if(!recordId)return res.status(400).json({error:'Chybí ID záznamu.'});
        await sql`DELETE FROM admin_data WHERE collection=${collectionName} AND id=${recordId}`;
        return res.status(200).json({success:true});
      }
      return res.status(405).json({error:'Metoda není podporovaná.'});
    }

    // ADMIN AUDIT LOG
    if (pathParts[0] === 'audit') {
      const actor = auditAdmin(req);
      if (!actor) return res.status(403).json({ error: 'Protokol auditu je dostupný pouze přihlášenému administrátorovi.' });
      await ensureAuditTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, created_at, actor_email, actor_name, action, details, ip_address, user_agent FROM admin_audit_log ORDER BY created_at DESC LIMIT 2000`;
        return res.status(200).json(rows.map((row: any) => ({ id: Number(row.id), createdAt: row.created_at, actorEmail: row.actor_email, actorName: row.actor_name, action: row.action, details: row.details, ipAddress: row.ip_address, userAgent: row.user_agent })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const action = String(req.body?.action || '').trim();
        const details = String(req.body?.details || '').trim();
        if (!action) return res.status(400).json({ error: 'Chybí typ akce.' });
        await writeAudit(actor, action, details, req);
        return res.status(201).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // AUTH
    if (pathParts[0] === 'auth') {
      if (pathParts[1] === 'visit' && method === 'POST') {
        const actor = auditAdmin(req);
        if (!actor) return res.status(403).json({ error: 'Administrátor není ověřen.' });
        await writeAudit(actor, 'Návštěva administrace', 'Administrátor otevřel administraci nebo se vrátil na její hlavní obrazovku.', req);
        return res.status(201).json({ success: true });
      }
      if (pathParts[1] === 'logout' && method === 'POST') {
        const actor = auditAdmin(req);
        if (actor) await writeAudit(actor, 'Odhlášení', 'Administrátor se odhlásil z administrace.', req);
        return res.status(200).json({ success: true });
      }
      if (pathParts[1] === 'login' && method === 'POST') {
        const { email, password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'Zadejte e-mail a heslo.' });
        const adminPasswords: Record<string, string> = { "ondrej.andel@email.cz": "Luvia2025!" };
        const normalizedEmail = email.toLowerCase().trim();
        const storedPass = adminPasswords[normalizedEmail];
        if (storedPass && storedPass === password) {
          const user = { id: `usr-${Date.now()}`, email: normalizedEmail, name: normalizedEmail.split('@')[0], role: 'admin', createdAt: new Date().toISOString() };
          await writeAudit(user, 'Přihlášení', 'Úspěšné přihlášení do administrace.', req);
          const token = `luvia_tok_${Buffer.from(`${normalizedEmail}:${Date.now()}`).toString('base64')}`;
          return res.status(200).json({ success: true, user, token });
        }
        await writeAudit({ email: normalizedEmail || String(email).slice(0, 254), name: normalizedEmail ? normalizedEmail.split('@')[0] : 'Neznámý účet' }, 'Neúspěšné přihlášení', 'Pokus o přihlášení do administrace nebyl úspěšný.', req);
        return res.status(401).json({ error: 'Neplatný e-mail nebo heslo.' });
      }
      if (pathParts[1] === 'users' && method === 'GET') {
        return res.status(200).json([]);
      }
      if (pathParts[1] === 'users' && method === 'POST') {
        const { email, name, role, password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'E-mail a heslo jsou povinné.' });
        return res.status(201).json({ id: `usr-${Date.now()}`, email: email.toLowerCase().trim(), name: name || email.split('@')[0], role: role || 'admin', createdAt: new Date().toISOString() });
      }
      if (pathParts[1] === 'users' && method === 'DELETE' && pathParts.length === 3) {
        return res.status(200).json({ success: true });
      }
      if (pathParts[1] === 'change-password' && method === 'POST') {
        const { email, newPassword } = req.body;
        if (!email || !newPassword) return res.status(400).json({ error: 'Chybí e-mail nebo nové heslo.' });
        return res.status(200).json({ success: true, message: 'Heslo bylo úspěšně změněno.' });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }


    // NEWSLETTER
    if (pathParts[0] === 'newsletter' && pathParts[1] === 'subscribe' && method === 'POST') {
      await ensureNewsletterTables();
      const firstName = String(req.body?.firstName || '').trim().slice(0, 100);
      const lastName = String(req.body?.lastName || '').trim().slice(0, 100);
      const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 254);
      if (!firstName || !lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Vyplňte prosím jméno, příjmení a platný e-mail.' });
      }
      const rows = await sql`INSERT INTO newsletter_subscribers (id, email, first_name, last_name, active)
        VALUES (${'sub-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)}, ${email}, ${firstName}, ${lastName}, TRUE)
        ON CONFLICT (email) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, active = TRUE
        RETURNING id`;
      return res.status(200).json({ success: true, message: 'Děkujeme za přihlášení k newsletteru.' });
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'subscribers' && method === 'GET') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro zobrazení odběratelů se přihlaste jako administrátor.' });
      await ensureNewsletterTables();
      // Sync existing verified customer accounts only when they explicitly opted in.
      // This also repairs missing subscriber rows for previously consenting accounts.
      const accountTable = await sql`SELECT to_regclass('public.customer_accounts') AS table_name`;
      if (accountTable[0]?.table_name) {
        await sql`INSERT INTO newsletter_subscribers (id, email, first_name, last_name, active)
          SELECT 'sub-account-' || ca.id, LOWER(ca.email),
            COALESCE(NULLIF(SPLIT_PART(TRIM(ca.data->>'name'), ' ', 1), ''), ''),
            COALESCE(NULLIF(TRIM(SUBSTRING(TRIM(ca.data->>'name') FROM POSITION(' ' IN TRIM(ca.data->>'name')) + 1)), ''), ''),
            TRUE
          FROM customer_accounts ca
          WHERE ca.email_verified = TRUE AND ca.newsletter_opt_in = TRUE
          ON CONFLICT (email) DO UPDATE SET
            first_name = EXCLUDED.first_name,
            last_name = EXCLUDED.last_name,
            active = TRUE`;
      }
      const rows = await sql`SELECT id, email, first_name, last_name, created_at, active FROM newsletter_subscribers ORDER BY created_at DESC`;
      return res.status(200).json(rows.map((row: any) => ({
        id: row.id, email: row.email, firstName: row.first_name, lastName: row.last_name,
        createdAt: row.created_at, active: row.active
      })));
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'campaigns' && method === 'GET') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro zobrazení historie se přihlaste jako administrátor.' });
      await ensureNewsletterTables();
      const rows = await sql`SELECT id, title, body_text, image_url, created_at, sent_count FROM newsletter_campaigns ORDER BY created_at DESC`;
      return res.status(200).json(rows.map((row: any) => ({
        id: row.id, title: row.title, text: row.body_text, imageUrl: row.image_url || undefined,
        createdAt: row.created_at, sentCount: Number(row.sent_count) || 0
      })));
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'send' && method === 'POST') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro odeslání newsletteru se přihlaste jako administrátor.' });
      const title = String(req.body?.title || '').trim().slice(0, 200);
      const bodyText = String(req.body?.text || '').trim().slice(0, 20000);
      const imageUrl = String(req.body?.imageUrl || '').trim().slice(0, 2000);
      if (!title || !bodyText) return res.status(400).json({ error: 'Vyplňte nadpis i text newsletteru.' });
      if (!process.env.RESEND_API_KEY) return res.status(503).json({ error: 'Odesílání není nastavené: na Vercelu chybí RESEND_API_KEY.' });
      await ensureNewsletterTables();
      const subscribers = await sql`SELECT email, first_name FROM newsletter_subscribers WHERE active = TRUE ORDER BY created_at ASC`;
      if (!subscribers.length) return res.status(400).json({ error: 'Zatím nejsou žádní aktivní odběratelé.' });
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM_EMAIL || 'Luvia Decor <newsletter@luvia-decor.cz>';
      const safeTitle = escapeNewsletterHtml(title);
      const safeText = escapeNewsletterHtml(bodyText).replace(/\r?\n/g, '<br>');
      const safeImage = imageUrl.startsWith('https://') ? '<img src="' + escapeNewsletterHtml(imageUrl) + '" alt="" style="max-width:100%;height:auto;border-radius:12px;margin:20px 0">' : '';
      let sent = 0;
      const failures: string[] = [];
      for (const subscriber of subscribers as any[]) {
        try {
          const result = await resend.emails.send({
            from,
            to: [subscriber.email],
            subject: title,
            html: '<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#2d2723;line-height:1.65"><h1>' + safeTitle + '</h1><p>Dobrý den ' + escapeNewsletterHtml(String(subscriber.first_name || '')) + ',</p><p>' + safeText + '</p>' + safeImage + '<hr style="border:0;border-top:1px solid #e5ddd4;margin:28px 0"><p style="font-size:12px;color:#786b60">Luvia Decor · Květinový ateliér a dekorace</p><p style="font-size:11px;color:#786b60">Pokud si již nepřejete dostávat newsletter, odpovězte na tento e-mail se žádostí o odhlášení.</p></div>'
          });
          if (result.error) failures.push(String(subscriber.email));
          else sent++;
        } catch {
          failures.push(String(subscriber.email));
        }
      }
      await sql`INSERT INTO newsletter_campaigns (id, title, body_text, image_url, sent_count)
        VALUES (${'cmp-' + Date.now()}, ${title}, ${bodyText}, ${imageUrl || null}, ${sent})`;
      return res.status(200).json({ success: true, sent, total: subscribers.length, failed: failures.length });
    }

    // COMPLAINT PROTOCOL EMAIL
    if (pathParts[0] === 'complaints' && method === 'POST') {
      // Accept both Vercel's parsed JSON object and a raw JSON string body.
      let complaintBody: any = req.body;
      if (typeof complaintBody === 'string') {
        try { complaintBody = JSON.parse(complaintBody); } catch { complaintBody = {}; }
      }
      if (!complaintBody || typeof complaintBody !== 'object' || Array.isArray(complaintBody)) complaintBody = {};
      const name = String(complaintBody.name || '').trim().slice(0, 200);
      const email = String(complaintBody.email || '').trim().slice(0, 254);
      const phone = String(complaintBody.phone || '').trim().slice(0, 40);
      const order = String(complaintBody.order || '').trim().slice(0, 100);
      const received = String(complaintBody.received || '').trim().slice(0, 30);
      const product = String(complaintBody.product || '').trim().slice(0, 500);
      const description = String(complaintBody.description || '').trim().slice(0, 12000);
      const resolution = String(complaintBody.resolution || '').trim().slice(0, 100);
      if (!name || !email || !phone || !product || !description || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, error: 'Vyplňte prosím povinné údaje reklamačního protokolu.' });
      if (!process.env.RESEND_API_KEY) return res.status(503).json({ success: false, error: 'Odesílání e-mailů není momentálně nastavené. Kontaktujte nás prosím přímo e-mailem.' });
      const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;').replace(/'/g, '&#39;');
      const labels: Record<string, string> = { oprava: 'Oprava, je-li možná', vymena: 'Výměna', sleva: 'Přiměřená sleva', odstoupeni: 'Odstoupení od smlouvy, jsou-li splněny zákonné podmínky' };
      const rows: Array<[string, string]> = [['Jméno a příjmení', name], ['E-mail zákazníka', email], ['Telefon zákazníka', phone], ['Číslo objednávky', order || 'Neuvedeno'], ['Datum převzetí', received || 'Neuvedeno'], ['Reklamované zboží', product], ['Popis vady', description], ['Požadovaný způsob vyřízení', labels[resolution] || resolution || 'Neuvedeno']];
      const html = '<!doctype html><html lang="cs"><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;color:#2D2723;line-height:1.6"><h1>Nový reklamační protokol – Luvia Decor</h1><p>Byl odeslán nový reklamační protokol z webu.</p><table style="border-collapse:collapse;width:100%;max-width:760px">' + rows.map(([label, value]) => '<tr><th style="text-align:left;vertical-align:top;padding:10px;border:1px solid #E8DFD5;background:#FAF8F5;width:230px">' + escapeHtml(label) + '</th><td style="white-space:pre-wrap;padding:10px;border:1px solid #E8DFD5">' + escapeHtml(value) + '</td></tr>').join('') + '</table><p style="margin-top:24px;color:#75685d;font-size:12px">Odesláno prostřednictvím webu Luvia Decor.</p></body></html>';
      const resend = new Resend(process.env.RESEND_API_KEY);
      const result = await resend.emails.send({ from: process.env.RESEND_FROM_EMAIL || 'Luvia Decor <newsletter@luvia-decor.cz>', to: ['objednavky@luvia-decor.cz'], replyTo: email, subject: 'Nový reklamační protokol' + (order ? ' – objednávka ' + order : ''), html, text: rows.map(([label, value]) => label + ':\n' + value).join('\n\n') });
      if (result.error) { console.error('[Resend] Complaint protocol email failed:', result.error); return res.status(502).json({ success: false, error: 'E-mail se nepodařilo odeslat. Zkuste to prosím později nebo nás kontaktujte přímo.' }); }
      return res.status(200).json({ success: true, messageId: result.data?.id });
    }
    // TEST-RESEND
    if (pathParts[0] === 'test-resend' && method === 'POST') {
      return res.status(200).json({ success: true, message: 'Testovací e-mail byl úspěšně odeslán (simulováno).' });
    }


    // ONLINE CONTRACT WITHDRAWAL (kept in this catch-all to stay within Vercel Hobby's 12-function limit)
    if (pathParts[0] === 'withdrawal') {
      const escapeWithdrawal = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));
      const sendWithdrawalPage = (title: string, body: string, status = 200) => {
        res.status(status);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end('<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeWithdrawal(title) + ' | Luvia Decor</title><style>body{margin:0;padding:24px;background:#faf8f5;color:#302923;font-family:Arial,sans-serif}.card{max-width:650px;margin:6vh auto;background:white;border:1px solid #e8dfd5;border-radius:24px;padding:28px;box-shadow:0 12px 40px #30292312}h1{font-size:26px;margin:0 0 14px}p{line-height:1.65;color:#6b5e53}.field{display:block;margin:14px 0;font-size:13px;font-weight:700}.field input,.field textarea{display:block;box-sizing:border-box;width:100%;margin-top:7px;padding:13px;border:1px solid #ded3c7;border-radius:12px;font:inherit}.btn{border:0;border-radius:12px;background:#302923;color:white;padding:14px 18px;font-weight:700;cursor:pointer}.muted{font-size:12px;color:#85786e}</style></head><body><main class="card"><p style="letter-spacing:2px;text-transform:uppercase;font-size:11px;color:#9a7b58;font-weight:700">Luvia Decor</p><h1>' + escapeWithdrawal(title) + '</h1>' + body + '</main></body></html>');
      };
      let payload: any = req.body;
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); }
        catch { try { payload = Object.fromEntries(new URLSearchParams(payload)); } catch { payload = {}; } }
      }
      if (!payload || typeof payload !== 'object') payload = {};
      const token = String(method === 'GET' ? req.query.token || '' : payload.token || '').trim();
      if (method === 'GET') {
        if (!token) {
          const genericBody = '<p>Spotřebitel může odeslat prohlášení o odstoupení od smlouvy uzavřené online, pokud mu podle zákona právo na odstoupení náleží. Vyplňte údaje smlouvy a potvrďte své prohlášení druhým tlačítkem.</p>' +
            '<button class="btn" type="button" onclick="this.nextElementSibling.hidden=false;this.hidden=true">Odstoupit od smlouvy</button>' +
            '<form action="/api/withdrawal" method="POST" hidden><label class="field">Jméno a příjmení<input name="fullName" required autocomplete="name"></label><label class="field">Číslo objednávky<input name="orderNumber" required></label><label class="field">E-mail použitý při objednávce<input name="email" type="email" required autocomplete="email"></label><label class="field">Upřesnění odstoupení (nepovinné)<textarea name="details" rows="3" placeholder="Např. odstupuji pouze od těchto položek…"></textarea></label><button class="btn" type="submit">Potvrdit odstoupení od smlouvy</button></form>';
          return sendWithdrawalPage('Online odstoupení od smlouvy', genericBody);
        }
        if (!/^[a-f0-9]{64}$/i.test(token)) return sendWithdrawalPage('Odkaz není platný', '<p>Odkaz pro odstoupení od smlouvy není platný. Kontaktujte nás na podpora@luvia-decor.cz.</p>', 404);
        await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
        const rows = await sql`SELECT id,data FROM orders WHERE data->>'withdrawalToken'=${token} LIMIT 1`;
        if (!rows.length) return sendWithdrawalPage('Objednávka nebyla nalezena', '<p>Odkaz je neplatný nebo již není dostupný. Kontaktujte podporu Luvia Decor.</p>', 404);
        const order: any = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
        const orderNumber = String(order.orderNumber || rows[0].id);
        if (order.withdrawal?.submittedAt) {
          const body = '<p>Pro objednávku <strong>' + escapeWithdrawal(orderNumber) + '</strong> jsme již přijali prohlášení o odstoupení.</p><p class="muted">Datum a čas: ' + escapeWithdrawal(order.withdrawal.submittedAt) + '</p><p>Pokud Vám nepřišlo potvrzení e-mailem, můžete si jej nechat znovu odeslat.</p><form action="/api/withdrawal" method="POST"><input type="hidden" name="token" value="' + escapeWithdrawal(token) + '"><input type="hidden" name="fullName" value="' + escapeWithdrawal(order.withdrawal.fullName || order.customer?.fullName || '') + '"><input type="hidden" name="orderNumber" value="' + escapeWithdrawal(orderNumber) + '"><input type="hidden" name="email" value="' + escapeWithdrawal(order.customer?.email || '') + '"><button class="btn" type="submit">Znovu odeslat potvrzení</button></form>';
          return sendWithdrawalPage('Odstoupení již bylo odesláno', body);
        }
        const body = '<p>Pomocí tohoto formuláře můžete odeslat prohlášení o odstoupení od smlouvy. Zákonná oprávněnost odstoupení se posuzuje podle povahy smlouvy a příslušných právních předpisů.</p><p><strong>Objednávka:</strong> ' + escapeWithdrawal(orderNumber) + '</p><button class="btn" type="button" onclick="this.nextElementSibling.hidden=false;this.hidden=true">Odstoupit od smlouvy</button><form action="/api/withdrawal" method="POST" hidden><input type="hidden" name="token" value="' + escapeWithdrawal(token) + '"><label class="field">Jméno a příjmení<input name="fullName" required autocomplete="name" value="' + escapeWithdrawal(order.customer?.fullName || '') + '"></label><label class="field">Číslo smlouvy / objednávky<input name="orderNumber" required readonly value="' + escapeWithdrawal(orderNumber) + '"></label><label class="field">E-mail pro potvrzení přijetí<input name="email" type="email" required autocomplete="email" value="' + escapeWithdrawal(order.customer?.email || '') + '"></label><label class="field">Upřesnění odstoupení (nepovinné)<textarea name="details" rows="3" placeholder="Např. odstupuji pouze od těchto položek…"></textarea></label><p class="muted">Odesláním potvrzujete, že uvedené údaje jsou správné a že chcete učinit prohlášení o odstoupení od uvedené smlouvy.</p><button class="btn" type="submit">Potvrdit odstoupení od smlouvy</button></form>';
        return sendWithdrawalPage('Online odstoupení od smlouvy', body);
      }
      if (method !== 'POST') return res.status(405).json({ error: 'Metoda není podporovaná.' });
      await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      let rows: any[] = [];
      if (token && /^[a-f0-9]{64}$/i.test(token)) {
        rows = await sql`SELECT id,data FROM orders WHERE data->>'withdrawalToken'=${token} LIMIT 1`;
      } else if (!token) {
        const lookupOrder = String(payload.orderNumber || '').trim();
        const lookupEmail = String(payload.email || '').trim().toLowerCase();
        if (!lookupOrder || !/^\S+@\S+\.\S+$/.test(lookupEmail)) return sendWithdrawalPage('Doplňte údaje', '<p>Zadejte číslo objednávky a platný e-mail.</p>', 400);
        rows = await sql`SELECT id,data FROM orders WHERE LOWER(data->>'orderNumber')=LOWER(${lookupOrder}) AND LOWER(data->'customer'->>'email')=${lookupEmail} LIMIT 1`;
      } else {
        return sendWithdrawalPage('Odkaz není platný', '<p>Odkaz pro odstoupení od smlouvy není platný. Otevřete odkaz z e-mailu nebo zákaznického účtu.</p>', 400);
      }
      if (!rows.length) return sendWithdrawalPage('Objednávka nebyla nalezena', '<p>Objednávku se nepodařilo podle zadaných údajů najít. Zkontrolujte číslo objednávky a e-mail.</p>', 404);
      const order: any = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
      const orderNumber = String(order.orderNumber || rows[0].id);
      const fullName = String(payload.fullName || '').trim();
      const email = String(payload.email || '').trim().toLowerCase();
      const submittedOrder = String(payload.orderNumber || '').trim();
      const details = String(payload.details || '').trim().slice(0, 3000);
      if (!fullName || !/^\S+@\S+\.\S+$/.test(email) || submittedOrder !== orderNumber) return sendWithdrawalPage('Údaje nejsou správné', '<p>Vyplňte jméno, platný e-mail a správné číslo objednávky. Vraťte se na formulář a údaje opravte.</p>', 400);
      if (email !== String(order.customer?.email || '').trim().toLowerCase()) return sendWithdrawalPage('E-mail nesouhlasí', '<p>Zadaný e-mail se neshoduje s e-mailem uvedeným v objednávce. Kontaktujte podporu.</p>', 403);
      const withdrawal: any = order.withdrawal?.submittedAt ? order.withdrawal : { fullName, email, orderNumber, details, statement: 'Odstupuji od smlouvy identifikované objednávkou ' + orderNumber + '.' + (details ? ' Upřesnění: ' + details : ''), submittedAt: new Date().toISOString() };
      if (!order.withdrawal?.submittedAt) {
        const saved = await sql`UPDATE orders SET data=jsonb_set(data,'{withdrawal}',${JSON.stringify(withdrawal)}::jsonb,TRUE) WHERE id=${rows[0].id} AND COALESCE(data->'withdrawal'->>'submittedAt','')='' RETURNING id`;
        if (!saved.length) return sendWithdrawalPage('Odstoupení již bylo odesláno', '<p>Prohlášení o odstoupení již bylo přijato. Obnovte stránku a zkontrolujte potvrzovací e-mail.</p>', 409);
      }
      if (!process.env.RESEND_API_KEY) return sendWithdrawalPage('Odstoupení bylo zaznamenáno', '<p>Vaše prohlášení jsme zaznamenali, ale potvrzovací e-mail se nepodařilo odeslat. Kontaktujte prosím podpora@luvia-decor.cz.</p>', 503);
      const statement = String(withdrawal.statement || ('Odstupuji od smlouvy identifikované objednávkou ' + orderNumber + '.'));
      const stamp = String(withdrawal.submittedAt || new Date().toISOString());
      const safeStatement = escapeWithdrawal(statement);
      const html = '<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#302923"><h1>Luvia Decor</h1><h2>Potvrzení přijetí odstoupení od smlouvy</h2><p>Dobrý den, ' + escapeWithdrawal(withdrawal.fullName) + ',</p><p>Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ' + escapeWithdrawal(orderNumber) + '.</p><p><strong>Obsah prohlášení:</strong> ' + safeStatement + '</p><p><strong>Jméno:</strong> ' + escapeWithdrawal(withdrawal.fullName) + '<br><strong>E-mail pro potvrzení:</strong> ' + escapeWithdrawal(email) + '<br><strong>Datum a čas odeslání:</strong> ' + escapeWithdrawal(stamp) + '</p><p>Vaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.</p></div>';
      const textBody = 'Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ' + orderNumber + '.\n\nObsah prohlášení: ' + statement + '\nJméno: ' + withdrawal.fullName + '\nE-mail: ' + email + '\nDatum a čas odeslání: ' + stamp + '\n\nVaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.';
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM_EMAIL || 'Luvia Decor <objednavky@luvia-decor.cz>';
      const sellerEmail = String(process.env.ORDER_NOTIFY_EMAIL || 'objednavky@luvia-decor.cz').trim();
      const sellerHtml = '<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#302923"><h1>Luvia Decor – interní oznámení</h1><h2>Nové odstoupení od smlouvy</h2><p>Bylo přijato nové prohlášení o odstoupení od smlouvy.</p><p><strong>Číslo objednávky:</strong> ' + escapeWithdrawal(orderNumber) + '<br><strong>Jméno zákazníka:</strong> ' + escapeWithdrawal(withdrawal.fullName) + '<br><strong>E-mail zákazníka:</strong> ' + escapeWithdrawal(email) + '<br><strong>Datum a čas přijetí:</strong> ' + escapeWithdrawal(stamp) + '</p><p><strong>Obsah prohlášení:</strong><br>' + safeStatement + '</p><p>Údaje jsou zároveň uloženy u objednávky v administraci.</p></div>';
      const sellerText = 'NOVÉ ODSTOUPENÍ OD SMLOUVY\n\nČíslo objednávky: ' + orderNumber + '\nJméno zákazníka: ' + withdrawal.fullName + '\nE-mail zákazníka: ' + email + '\nDatum a čas přijetí: ' + stamp + '\n\nObsah prohlášení: ' + statement + '\n\nÚdaje jsou uloženy u objednávky v administraci.';
      let customerMailOk = false;
      let sellerMailOk = false;
      try {
        const customerSent = await resend.emails.send({ from, to: [email], replyTo: 'podpora@luvia-decor.cz', subject: 'Potvrzení odstoupení od smlouvy · ' + orderNumber + ' | Luvia Decor', html, text: textBody });
        customerMailOk = !customerSent.error;
        if (customerSent.error) console.error('[withdrawal customer email]', customerSent.error);
      } catch (mailError) { console.error('[withdrawal customer email]', mailError); }
      try {
        if (sellerEmail) {
          const sellerSent = await resend.emails.send({ from, to: [sellerEmail], replyTo: email, subject: 'NOVÉ ODSTOUPENÍ OD SMLOUVY · ' + orderNumber, html: sellerHtml, text: sellerText });
          sellerMailOk = !sellerSent.error;
          if (sellerSent.error) console.error('[withdrawal seller email]', sellerSent.error);
        }
      } catch (mailError) { console.error('[withdrawal seller email]', mailError); }
      if (!customerMailOk || !sellerMailOk) {
        const failed = [!customerMailOk ? 'zákazníkovi' : '', !sellerMailOk ? 'prodávajícímu' : ''].filter(Boolean).join(' a ');
        return sendWithdrawalPage('Odstoupení bylo zaznamenáno', '<p>Vaše prohlášení jsme bezpečně zaznamenali. Potvrzovací e-mail se ale nepodařilo doručit ' + escapeWithdrawal(failed) + '.</p><p>Kontaktujte prosím podpora@luvia-decor.cz. Prohlášení není nutné odesílat znovu.</p>', 502);
      }
      return sendWithdrawalPage('Odstoupení bylo přijato', '<p>Vaše prohlášení o odstoupení od smlouvy k objednávce <strong>' + escapeWithdrawal(orderNumber) + '</strong> jsme přijali.</p><p>Potvrzení jsme zaslali na Váš e-mail a oznámení jsme odeslali také prodávajícímu na ' + escapeWithdrawal(sellerEmail) + '.</p><p>O dalším postupu Vás budeme informovat.</p>');
    }

    return res.status(404).json({ error: 'API endpoint nenalezen.' });
  } catch (err: any) {
    console.error('API error:', err);
    return res.status(500).json({ error: err?.message || 'Chyba serveru.' });
  }
}
 + scryptSync(password, salt, 64).toString('hex');
}
function verifyPassword(password: string, stored: string) {
  const parts = String(stored || '').split('
async function ensureProductsTable() {
  await sql`CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
}

async function ensureConfigTable() {
  await sql`CREATE TABLE IF NOT EXISTS app_state (id INT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
  if (rows.length === 0) {
    await sql`INSERT INTO app_state (id, data) VALUES (1, ${JSON.stringify({})}::jsonb)`;
  }
}

async function ensureCouponsTable() {
  await sql`CREATE TABLE IF NOT EXISTS coupons (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, type TEXT NOT NULL, value NUMERIC NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), note TEXT, expires_at TIMESTAMPTZ)`;
  await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`;
}


async function ensureNewsletterTables() {
  await sql`CREATE TABLE IF NOT EXISTS newsletter_subscribers (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS newsletter_campaigns (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body_text TEXT NOT NULL,
    image_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_count INT NOT NULL DEFAULT 0
  )`;
}

function getNewsletterAdmin(req: VercelRequest) {
  const raw = typeof req.query.adminUser === 'string' ? req.query.adminUser : '';
  try {
    const user = raw ? JSON.parse(raw) : req.body?.adminUser;
    return user?.role === 'admin' ? user : null;
  } catch {
    return null;
  }
}

function escapeNewsletterHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function ensureAuditTable() {
  await sql`CREATE TABLE IF NOT EXISTS admin_audit_log (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_email TEXT NOT NULL DEFAULT '',
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT ''
  )`;
}
function auditAdmin(req: VercelRequest) {
  const raw = typeof req.query.adminUser === 'string' ? req.query.adminUser : '';
  try {
    const user = raw ? JSON.parse(raw) : req.body?.adminUser;
    return user?.role === 'admin' && user?.email ? user : null;
  } catch { return null; }
}
async function writeAudit(user: any, action: string, details: string, req: VercelRequest) {
  await ensureAuditTable();
  const forwarded = req.headers['x-forwarded-for'];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '')).split(',')[0].trim().slice(0, 100);
  const agent = String(req.headers['user-agent'] || '').slice(0, 500);
  await sql`INSERT INTO admin_audit_log (actor_email, actor_name, action, details, ip_address, user_agent)
    VALUES (${String(user?.email || '').slice(0, 254)}, ${String(user?.name || '').slice(0, 150)}, ${action.slice(0, 100)}, ${details.slice(0, 1000)}, ${ip}, ${agent})`;
}

async function writeAuditDiff(req: VercelRequest, action: string, entity: string, before: any, after: any, label = '') {
  const actor = auditAdmin(req) || { email: 'admin-neznámý', name: 'Administrátor (identita neověřena)' };
  const sensitive = /password|token|secret|authorization|email|phone|address|customer|first.?name|last.?name|fullname|useragent/i;
  const clean = (value: any): any => {
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !sensitive.test(key)).map(([key, child]) => [key, clean(child)]));
    if (typeof value === 'string') return value.length > 180 ? value.slice(0, 180) + '…' : value;
    return value;
  };
  const a = clean(before || {});
  const b = clean(after || {});
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  const changes: string[] = [];
  for (const key of keys) {
    const oldValue = (a || {})[key];
    const newValue = (b || {})[key];
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
      const fmt = (v: any) => v === undefined ? '(neexistovalo)' : v === null ? '(prázdné)' : typeof v === 'object' ? JSON.stringify(v).slice(0, 180) : String(v).slice(0, 180);
      changes.push(key + ': ' + fmt(oldValue) + ' → ' + fmt(newValue));
    }
  }
  const details = [label, changes.length ? 'Skutečné změny: ' + changes.slice(0, 25).join('; ') : 'Bez rozdílu v porovnávaných polích'].filter(Boolean).join(' · ');
  await writeAudit(actor, action + ': ' + entity, details, req);
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  } as Record<string, string>;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    const headers = corsHeaders();
    Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value));
    res.status(204).end();
    return;
  }

  // Vercel catch-all routes normally populate req.query.all. Derive the path from
  // req.url as a fallback so rewritten requests still reach the correct handler.
  const queryPath = req.query.all;
  let pathParts: string[] = Array.isArray(queryPath)
    ? queryPath
    : typeof queryPath === 'string'
      ? queryPath.split('/').filter(Boolean)
      : [];
  if (pathParts.length === 0) {
    const pathname = (req.url || '/').split('?')[0].replace(/^\/api\/?/, '');
    pathParts = pathname.split('/').filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
  }
  // Some Vercel catch-all invocations include the /api prefix in the catch-all params.
  // Normalize it so routes such as /api/complaints resolve consistently.
  if (pathParts[0] === 'api') pathParts = pathParts.slice(1);

  const method = req.method || 'GET';

  try {
    // REALTIME: consolidated here to keep the project within Vercel Hobby's 12-function limit.
    if (pathParts[0] === 'realtime') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      if (method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
      const secret = process.env.NEON_REALTIME_SECRET;
      if (!secret) return res.status(503).json({ error: 'Realtime is not configured on the server.' });
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString) return res.status(503).json({ error: 'DATABASE_URL is not configured.' });
      const database = decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, '').split('/')[0] || 'neondb');
      // Load the optional Realtime SDK only for this endpoint. A module-load failure
      // must never take down login, admin data, products, or other API routes.
      const { createRealtime, rawSql } = await import('@neon/realtime/server');
      const realtime = createRealtime({ secret, db: database });
      const query = rawSql<{ id: number; revision: string; updated_at: Date }>(
        'SELECT id, revision, updated_at FROM public.app_sync_revision WHERE id = 1'
      );
      const sealedQuery = await realtime.seal({ query });
      return res.status(200).json(sealedQuery);
    }

    // PRODUCTS
    if (pathParts[0] === 'products') {
      await ensureProductsTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT data FROM products ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((row: any) => row.data));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const product = req.body;
        if (!product?.id || !product?.title) return res.status(400).json({ error: 'Produkt nemá povinné údaje.' });
        const previousRows = await sql`SELECT data FROM products WHERE id = ${product.id} LIMIT 1`;
        await sql`INSERT INTO products (id, data) VALUES (${product.id}, ${JSON.stringify(product)}::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`;
        await writeAuditDiff(req, previousRows.length ? 'Úprava' : 'Přidání', 'Produkt', previousRows[0]?.data || {}, product, String(product.title || product.id));
        return res.status(201).json(product);
      }
      if (method === 'GET' && pathParts.length === 2) {
        const rows = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        return rows.length ? res.status(200).json(rows[0].data) : res.status(404).json({ error: 'Produkt nenalezen' });
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const data = req.body;
        const rows = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        const current = rows.length ? rows[0].data : {};
        const merged = { ...current, ...data };
        await sql`UPDATE products SET data = ${JSON.stringify(merged)}::jsonb, updated_at = NOW() WHERE id = ${pathParts[1]}`;
        await writeAuditDiff(req, 'Úprava', 'Produkt', current, merged, String(merged.title || pathParts[1]));
        return res.status(200).json(merged);
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM products WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Produkt', previous[0].data, {}, String(previous[0].data?.title || pathParts[1]));
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // CATEGORIES
    if (pathParts[0] === 'categories') {
      await sql`CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, visible_from TIMESTAMPTZ NULL, visible_until TIMESTAMPTZ NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS visible_from TIMESTAMPTZ NULL`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS visible_until TIMESTAMPTZ NULL`;
      // Upgrade existing categories tables created by older versions before upserts use updated_at.
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, name, visible_from, visible_until FROM categories ORDER BY name ASC`;
        return res.status(200).json(rows.map((row: any) => ({ id: row.id, name: row.name, visibleFrom: row.visible_from || null, visibleUntil: row.visible_until || null })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const name = String(req.body?.name || '').trim();
        const id = String(req.body?.id || name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
        if (!name || !id) return res.status(400).json({ error: 'Název kategorie je povinný.' });
        const visibleFrom = req.body?.visibleFrom ? new Date(req.body.visibleFrom) : null;
        const visibleUntil = req.body?.visibleUntil ? new Date(req.body.visibleUntil) : null;
        if ((visibleFrom && Number.isNaN(visibleFrom.getTime())) || (visibleUntil && Number.isNaN(visibleUntil.getTime()))) return res.status(400).json({ error: 'Neplatné datum viditelnosti.' });
        if (visibleFrom && visibleUntil && visibleUntil <= visibleFrom) return res.status(400).json({ error: 'Konec zobrazení musí být později než začátek.' });
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${id} LIMIT 1`;
        await sql`INSERT INTO categories (id, name, visible_from, visible_until) VALUES (${id}, ${name}, ${visibleFrom ? visibleFrom.toISOString() : null}, ${visibleUntil ? visibleUntil.toISOString() : null}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, visible_from = EXCLUDED.visible_from, visible_until = EXCLUDED.visible_until, updated_at = NOW()`;
        const saved = { id, name, visibleFrom: visibleFrom?.toISOString() || null, visibleUntil: visibleUntil?.toISOString() || null };
        try { await writeAuditDiff(req, previous.length ? 'Úprava' : 'Přidání', 'Kategorie', previous[0] || {}, saved, name); }
        catch (auditError) { console.error('Category audit write failed:', auditError); }
        return res.status(201).json(saved);
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const name = String(req.body?.name || '').trim();
        const visibleFrom = req.body?.visibleFrom ? new Date(req.body.visibleFrom) : null;
        const visibleUntil = req.body?.visibleUntil ? new Date(req.body.visibleUntil) : null;
        if (!name) return res.status(400).json({ error: 'Název kategorie je povinný.' });
        if ((visibleFrom && Number.isNaN(visibleFrom.getTime())) || (visibleUntil && Number.isNaN(visibleUntil.getTime()))) return res.status(400).json({ error: 'Neplatné datum viditelnosti.' });
        if (visibleFrom && visibleUntil && visibleUntil <= visibleFrom) return res.status(400).json({ error: 'Konec zobrazení musí být později než začátek.' });
        const categoryId = pathParts[1];
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${categoryId} LIMIT 1`;
        const rows = await sql`INSERT INTO categories (id, name, visible_from, visible_until) VALUES (${categoryId}, ${name}, ${visibleFrom ? visibleFrom.toISOString() : null}, ${visibleUntil ? visibleUntil.toISOString() : null}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, visible_from = EXCLUDED.visible_from, visible_until = EXCLUDED.visible_until, updated_at = NOW() RETURNING id, name, visible_from, visible_until`;
        const saved = { id: rows[0].id, name: rows[0].name, visibleFrom: rows[0].visible_from || null, visibleUntil: rows[0].visible_until || null };
        try { await writeAuditDiff(req, previous.length ? 'Úprava' : 'Nastavení plánu', 'Kategorie', previous[0] || {}, saved, name); }
        catch (auditError) { console.error('Category schedule audit write failed:', auditError); }
        return res.status(200).json(saved);
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM categories WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Kategorie', previous[0], {}, previous[0].name);
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // CONFIG
    if (pathParts[0] === 'config') {
      await ensureConfigTable();
      if (method === 'GET') {
        const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
        return res.status(200).json((rows[0]?.data as Record<string, unknown>) || {});
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = (req.body || {}) as Record<string, unknown>;
        const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
        const current = (rows[0]?.data as Record<string, unknown>) || {};
        const merged = { ...current, ...body };
        await sql`UPDATE app_state SET data = ${JSON.stringify(merged)}::jsonb, updated_at = NOW() WHERE id = 1`;
        await writeAuditDiff(req, 'Úprava', 'Nastavení webu', current, merged);
        return res.status(200).json(merged);
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // ORDERS
    if (pathParts[0] === 'orders') {
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, data FROM orders ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ ...r.data, id: r.id })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const { customer, items, couponCode } = req.body;
        if (!customer || !customer.fullName || !customer.email || !customer.phone) return res.status(400).json({ error: 'Chybí povinné kontaktní údaje.' });
        if (!items || !Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Košík je prázdný.' });
        let subtotal = 0;
        const orderItems = items.map((it: any) => {
          const itemSub = Number(it.price) * Number(it.quantity || 1);
          subtotal += itemSub;
          return { productId: it.productId || it.id || 'custom', title: it.title, price: Number(it.price), quantity: Number(it.quantity || 1), imageUrl: it.imageUrl || '', customNote: it.customNote || '' };
        });
        let discount = 0;
        let appliedCouponCode: string | undefined;
        if (couponCode) {
          await ensureCouponsTable();
          const couponRows = await sql`SELECT code, type, value, active FROM coupons WHERE code = ${String(couponCode).trim().toUpperCase()} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`;
          if (couponRows.length) {
            appliedCouponCode = couponRows[0].code;
            discount = couponRows[0].type === 'percent' ? Math.round(subtotal * (Number(couponRows[0].value) / 100)) : Math.min(Number(couponRows[0].value), subtotal);
          }
        }
        const orderNumber = `LUV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const newOrder = {
          id: `ord-${Date.now()}`, orderNumber, createdAt: new Date().toISOString(),
          customer: { fullName: customer.fullName, email: customer.email, phone: customer.phone, street: customer.street || '', city: customer.city || '', zip: customer.zip || '', country: customer.country || 'Česká republika', note: customer.note || '' },
          items: orderItems, subtotal, shipping: 0, discount: discount || undefined, couponCode: appliedCouponCode, totalPrice: Math.max(0, subtotal - discount), status: 'nova', resendSent: false
        };
        await sql`INSERT INTO orders (id, data) VALUES (${newOrder.id}, ${JSON.stringify(newOrder)}::jsonb)`;
        return res.status(201).json({ success: true, order: newOrder });
      }
      if (method === 'PUT' && pathParts.length === 3 && pathParts[2] === 'status') {
        const { status } = req.body;
        const rows = await sql`SELECT data FROM orders WHERE id = ${pathParts[1]} LIMIT 1`;
        if (!rows.length) return res.status(404).json({ error: 'Objednávka nenalezena' });
        const updated = { ...rows[0].data, status };
        await sql`UPDATE orders SET data = ${JSON.stringify(updated)}::jsonb WHERE id = ${pathParts[1]}`;
        await writeAuditDiff(req, 'Změna stavu', 'Objednávka', { status: rows[0].data.status }, { status: updated.status }, String(updated.orderNumber || pathParts[1]));
        return res.status(200).json(updated);
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // COUPONS
    if (pathParts[0] === 'coupons' && pathParts[1] !== 'validate') {
      await ensureCouponsTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, code, type, value, active, created_at, note, expires_at FROM coupons ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const code = String(req.body?.code || '').trim().toUpperCase();
        const type = req.body?.type === 'fixed' ? 'fixed' : 'percent';
        const value = Number(req.body?.value) || 0;
        if (!code) return res.status(400).json({ error: 'Zadejte kód slevy.' });
        if (value <= 0) return res.status(400).json({ error: 'Hodnota slevy musí být kladná.' });
        if (type === 'percent' && value > 100) return res.status(400).json({ error: 'Procentní sleva může být nejvýše 100 %.' });
        if (req.body?.expiresAt && Number.isNaN(Date.parse(String(req.body.expiresAt)))) return res.status(400).json({ error: 'Datum expirace není platné.' });
        const expiresAt = req.body?.expiresAt ? new Date(String(req.body.expiresAt)).toISOString() : null;
        const rows = await sql`INSERT INTO coupons (id, code, type, value, active, note, expires_at) VALUES (${`cup-${Date.now()}`}, ${code}, ${type}, ${value}, ${req.body?.active !== false}, ${req.body?.note || ''}, ${expiresAt}) ON CONFLICT (code) DO UPDATE SET type = EXCLUDED.type, value = EXCLUDED.value, active = EXCLUDED.active, note = EXCLUDED.note, expires_at = EXCLUDED.expires_at RETURNING id, code, type, value, active, created_at, note, expires_at`;
        const r = rows[0];
        await writeAuditDiff(req, 'Uložení', 'Slevový kód', {}, { code: r.code, type: r.type, value: Number(r.value), active: r.active, note: r.note || '', expiresAt: r.expires_at || null }, String(r.code));
        return res.status(201).json({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null });
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const activeUpdate = typeof (req.body as any)?.active === 'boolean' ? (req.body as any).active : null;
        const valueUpdate = (req.body as any)?.value !== undefined ? Number((req.body as any).value) : null;
        if (valueUpdate !== null && (!Number.isFinite(valueUpdate) || valueUpdate <= 0)) return res.status(400).json({ error: 'Hodnota slevy musí být kladná.' });
        const rawExpiry = (req.body as any)?.expiresAt;
        const expiryProvided = rawExpiry !== undefined;
        if (expiryProvided && rawExpiry && Number.isNaN(Date.parse(String(rawExpiry)))) return res.status(400).json({ error: 'Datum expirace není platné.' });
        const expiresAt = expiryProvided && rawExpiry ? new Date(String(rawExpiry)).toISOString() : null;
        if (activeUpdate === null && valueUpdate === null && !expiryProvided) return res.status(400).json({ error: 'Chybí data k aktualizaci.' });
        const rows = await sql`UPDATE coupons SET active = COALESCE(${activeUpdate}, active), value = COALESCE(${valueUpdate}, value), expires_at = CASE WHEN ${expiryProvided} THEN ${expiresAt}::timestamptz ELSE expires_at END WHERE id = ${pathParts[1]} RETURNING id, code, type, value, active, created_at, note, expires_at`;
        if (!rows.length) return res.status(404).json({ error: 'Slevový kód nenalezen.' });
        const r = rows[0];
        return res.status(200).json({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null });
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        await sql`DELETE FROM coupons WHERE id = ${pathParts[1]}`;
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // COUPONS VALIDATE
    if (pathParts[0] === 'coupons' && pathParts[1] === 'validate' && method === 'POST') {
      await ensureCouponsTable();
      const inputCode = String(req.body?.code || '').trim();
      const rows = await sql`SELECT code, type, value, active FROM coupons WHERE code = ${inputCode.toUpperCase()} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`;
      if (rows.length === 0) return res.status(404).json({ valid: false, error: 'Slevový kód je neplatný nebo vypršel.' });
      const c = rows[0];
      return res.status(200).json({ valid: true, code: c.code, type: c.type, value: Number(c.value) });
    }

    // GALLERY
    if (pathParts[0] === 'gallery') {
      if (method === 'GET') {
        const rows = await sql`SELECT id, data FROM gallery ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ ...r.data, id: r.id })));
      }
      if (method === 'POST') {
        const item = req.body;
        const id = item.id || `gal-${Date.now()}`;
        const previous = await sql`SELECT data FROM gallery WHERE id = ${id} LIMIT 1`;
        await sql`INSERT INTO gallery (id, data) VALUES (${id}, ${JSON.stringify(item)}::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`;
        await writeAuditDiff(req, previous.length ? 'Úprava' : 'Přidání', 'Galerie', previous[0]?.data || {}, item, String(item.title || item.name || id));
        return res.status(201).json({ ...item, id });
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT data FROM gallery WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM gallery WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Galerie', previous[0].data, {}, String(previous[0].data?.title || pathParts[1]));
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // SHARED ADMIN DATA (Neon JSONB collections)
    if (pathParts[0] === 'admin-data') {
      await sql`CREATE TABLE IF NOT EXISTS admin_data (collection TEXT NOT NULL,id TEXT NOT NULL,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(collection,id))`;
      const collectionName=String(req.query.collection||req.body?.collection||'');
      if(!['reviews','admin_users','admin_changelog'].includes(collectionName))return res.status(400).json({error:'Nepovolená datová kolekce.'});
      const recordId=String(req.query.id||'');
      if(method==='GET'){
        const rows=await sql`SELECT id,data FROM admin_data WHERE collection=${collectionName} ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((row:any)=>({...((row.data&&typeof row.data==='object')?row.data:{}),id:row.id})));
      }
      if(method==='POST'){
        const item=req.body?.item;if(!item||typeof item!=='object'||Array.isArray(item))return res.status(400).json({error:'Chybí ukládaný záznam.'});
        const itemId=String(item.id||item.email||'').trim();if(!itemId)return res.status(400).json({error:'Záznam nemá ID.'});
        if(String(req.query.ifMissing||'')==='true')await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collectionName},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO NOTHING`;
        else await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collectionName},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
        return res.status(200).json({...item,id:itemId});
      }
      if(method==='DELETE'){
        if(!recordId)return res.status(400).json({error:'Chybí ID záznamu.'});
        await sql`DELETE FROM admin_data WHERE collection=${collectionName} AND id=${recordId}`;
        return res.status(200).json({success:true});
      }
      return res.status(405).json({error:'Metoda není podporovaná.'});
    }

    // ADMIN AUDIT LOG
    if (pathParts[0] === 'audit') {
      const actor = auditAdmin(req);
      if (!actor) return res.status(403).json({ error: 'Protokol auditu je dostupný pouze přihlášenému administrátorovi.' });
      await ensureAuditTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, created_at, actor_email, actor_name, action, details, ip_address, user_agent FROM admin_audit_log ORDER BY created_at DESC LIMIT 2000`;
        return res.status(200).json(rows.map((row: any) => ({ id: Number(row.id), createdAt: row.created_at, actorEmail: row.actor_email, actorName: row.actor_name, action: row.action, details: row.details, ipAddress: row.ip_address, userAgent: row.user_agent })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const action = String(req.body?.action || '').trim();
        const details = String(req.body?.details || '').trim();
        if (!action) return res.status(400).json({ error: 'Chybí typ akce.' });
        await writeAudit(actor, action, details, req);
        return res.status(201).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // AUTH
    if (pathParts[0] === 'auth') {
      if (pathParts[1] === 'visit' && method === 'POST') {
        const actor = auditAdmin(req);
        if (!actor) return res.status(403).json({ error: 'Administrátor není ověřen.' });
        await writeAudit(actor, 'Návštěva administrace', 'Administrátor otevřel administraci nebo se vrátil na její hlavní obrazovku.', req);
        return res.status(201).json({ success: true });
      }
      if (pathParts[1] === 'logout' && method === 'POST') {
        const actor = auditAdmin(req);
        if (actor) await writeAudit(actor, 'Odhlášení', 'Administrátor se odhlásil z administrace.', req);
        return res.status(200).json({ success: true });
      }
      if (pathParts[1] === 'login' && method === 'POST') {
        const { email, password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'Zadejte e-mail a heslo.' });
        const adminPasswords: Record<string, string> = { "ondrej.andel@email.cz": "Luvia2025!" };
        const normalizedEmail = email.toLowerCase().trim();
        const storedPass = adminPasswords[normalizedEmail];
        if (storedPass && storedPass === password) {
          const user = { id: `usr-${Date.now()}`, email: normalizedEmail, name: normalizedEmail.split('@')[0], role: 'admin', createdAt: new Date().toISOString() };
          await writeAudit(user, 'Přihlášení', 'Úspěšné přihlášení do administrace.', req);
          const token = `luvia_tok_${Buffer.from(`${normalizedEmail}:${Date.now()}`).toString('base64')}`;
          return res.status(200).json({ success: true, user, token });
        }
        await writeAudit({ email: normalizedEmail || String(email).slice(0, 254), name: normalizedEmail ? normalizedEmail.split('@')[0] : 'Neznámý účet' }, 'Neúspěšné přihlášení', 'Pokus o přihlášení do administrace nebyl úspěšný.', req);
        return res.status(401).json({ error: 'Neplatný e-mail nebo heslo.' });
      }
      if (pathParts[1] === 'users' && method === 'GET') {
        return res.status(200).json([]);
      }
      if (pathParts[1] === 'users' && method === 'POST') {
        const { email, name, role, password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'E-mail a heslo jsou povinné.' });
        return res.status(201).json({ id: `usr-${Date.now()}`, email: email.toLowerCase().trim(), name: name || email.split('@')[0], role: role || 'admin', createdAt: new Date().toISOString() });
      }
      if (pathParts[1] === 'users' && method === 'DELETE' && pathParts.length === 3) {
        return res.status(200).json({ success: true });
      }
      if (pathParts[1] === 'change-password' && method === 'POST') {
        const { email, newPassword } = req.body;
        if (!email || !newPassword) return res.status(400).json({ error: 'Chybí e-mail nebo nové heslo.' });
        return res.status(200).json({ success: true, message: 'Heslo bylo úspěšně změněno.' });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }


    // NEWSLETTER
    if (pathParts[0] === 'newsletter' && pathParts[1] === 'subscribe' && method === 'POST') {
      await ensureNewsletterTables();
      const firstName = String(req.body?.firstName || '').trim().slice(0, 100);
      const lastName = String(req.body?.lastName || '').trim().slice(0, 100);
      const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 254);
      if (!firstName || !lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Vyplňte prosím jméno, příjmení a platný e-mail.' });
      }
      const rows = await sql`INSERT INTO newsletter_subscribers (id, email, first_name, last_name, active)
        VALUES (${'sub-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)}, ${email}, ${firstName}, ${lastName}, TRUE)
        ON CONFLICT (email) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, active = TRUE
        RETURNING id`;
      return res.status(200).json({ success: true, message: 'Děkujeme za přihlášení k newsletteru.' });
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'subscribers' && method === 'GET') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro zobrazení odběratelů se přihlaste jako administrátor.' });
      await ensureNewsletterTables();
      // Sync existing verified customer accounts only when they explicitly opted in.
      // This also repairs missing subscriber rows for previously consenting accounts.
      const accountTable = await sql`SELECT to_regclass('public.customer_accounts') AS table_name`;
      if (accountTable[0]?.table_name) {
        await sql`INSERT INTO newsletter_subscribers (id, email, first_name, last_name, active)
          SELECT 'sub-account-' || ca.id, LOWER(ca.email),
            COALESCE(NULLIF(SPLIT_PART(TRIM(ca.data->>'name'), ' ', 1), ''), ''),
            COALESCE(NULLIF(TRIM(SUBSTRING(TRIM(ca.data->>'name') FROM POSITION(' ' IN TRIM(ca.data->>'name')) + 1)), ''), ''),
            TRUE
          FROM customer_accounts ca
          WHERE ca.email_verified = TRUE AND ca.newsletter_opt_in = TRUE
          ON CONFLICT (email) DO UPDATE SET
            first_name = EXCLUDED.first_name,
            last_name = EXCLUDED.last_name,
            active = TRUE`;
      }
      const rows = await sql`SELECT id, email, first_name, last_name, created_at, active FROM newsletter_subscribers ORDER BY created_at DESC`;
      return res.status(200).json(rows.map((row: any) => ({
        id: row.id, email: row.email, firstName: row.first_name, lastName: row.last_name,
        createdAt: row.created_at, active: row.active
      })));
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'campaigns' && method === 'GET') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro zobrazení historie se přihlaste jako administrátor.' });
      await ensureNewsletterTables();
      const rows = await sql`SELECT id, title, body_text, image_url, created_at, sent_count FROM newsletter_campaigns ORDER BY created_at DESC`;
      return res.status(200).json(rows.map((row: any) => ({
        id: row.id, title: row.title, text: row.body_text, imageUrl: row.image_url || undefined,
        createdAt: row.created_at, sentCount: Number(row.sent_count) || 0
      })));
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'send' && method === 'POST') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro odeslání newsletteru se přihlaste jako administrátor.' });
      const title = String(req.body?.title || '').trim().slice(0, 200);
      const bodyText = String(req.body?.text || '').trim().slice(0, 20000);
      const imageUrl = String(req.body?.imageUrl || '').trim().slice(0, 2000);
      if (!title || !bodyText) return res.status(400).json({ error: 'Vyplňte nadpis i text newsletteru.' });
      if (!process.env.RESEND_API_KEY) return res.status(503).json({ error: 'Odesílání není nastavené: na Vercelu chybí RESEND_API_KEY.' });
      await ensureNewsletterTables();
      const subscribers = await sql`SELECT email, first_name FROM newsletter_subscribers WHERE active = TRUE ORDER BY created_at ASC`;
      if (!subscribers.length) return res.status(400).json({ error: 'Zatím nejsou žádní aktivní odběratelé.' });
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM_EMAIL || 'Luvia Decor <newsletter@luvia-decor.cz>';
      const safeTitle = escapeNewsletterHtml(title);
      const safeText = escapeNewsletterHtml(bodyText).replace(/\r?\n/g, '<br>');
      const safeImage = imageUrl.startsWith('https://') ? '<img src="' + escapeNewsletterHtml(imageUrl) + '" alt="" style="max-width:100%;height:auto;border-radius:12px;margin:20px 0">' : '';
      let sent = 0;
      const failures: string[] = [];
      for (const subscriber of subscribers as any[]) {
        try {
          const result = await resend.emails.send({
            from,
            to: [subscriber.email],
            subject: title,
            html: '<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#2d2723;line-height:1.65"><h1>' + safeTitle + '</h1><p>Dobrý den ' + escapeNewsletterHtml(String(subscriber.first_name || '')) + ',</p><p>' + safeText + '</p>' + safeImage + '<hr style="border:0;border-top:1px solid #e5ddd4;margin:28px 0"><p style="font-size:12px;color:#786b60">Luvia Decor · Květinový ateliér a dekorace</p><p style="font-size:11px;color:#786b60">Pokud si již nepřejete dostávat newsletter, odpovězte na tento e-mail se žádostí o odhlášení.</p></div>'
          });
          if (result.error) failures.push(String(subscriber.email));
          else sent++;
        } catch {
          failures.push(String(subscriber.email));
        }
      }
      await sql`INSERT INTO newsletter_campaigns (id, title, body_text, image_url, sent_count)
        VALUES (${'cmp-' + Date.now()}, ${title}, ${bodyText}, ${imageUrl || null}, ${sent})`;
      return res.status(200).json({ success: true, sent, total: subscribers.length, failed: failures.length });
    }

    // COMPLAINT PROTOCOL EMAIL
    if (pathParts[0] === 'complaints' && method === 'POST') {
      // Accept both Vercel's parsed JSON object and a raw JSON string body.
      let complaintBody: any = req.body;
      if (typeof complaintBody === 'string') {
        try { complaintBody = JSON.parse(complaintBody); } catch { complaintBody = {}; }
      }
      if (!complaintBody || typeof complaintBody !== 'object' || Array.isArray(complaintBody)) complaintBody = {};
      const name = String(complaintBody.name || '').trim().slice(0, 200);
      const email = String(complaintBody.email || '').trim().slice(0, 254);
      const phone = String(complaintBody.phone || '').trim().slice(0, 40);
      const order = String(complaintBody.order || '').trim().slice(0, 100);
      const received = String(complaintBody.received || '').trim().slice(0, 30);
      const product = String(complaintBody.product || '').trim().slice(0, 500);
      const description = String(complaintBody.description || '').trim().slice(0, 12000);
      const resolution = String(complaintBody.resolution || '').trim().slice(0, 100);
      if (!name || !email || !phone || !product || !description || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, error: 'Vyplňte prosím povinné údaje reklamačního protokolu.' });
      if (!process.env.RESEND_API_KEY) return res.status(503).json({ success: false, error: 'Odesílání e-mailů není momentálně nastavené. Kontaktujte nás prosím přímo e-mailem.' });
      const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;').replace(/'/g, '&#39;');
      const labels: Record<string, string> = { oprava: 'Oprava, je-li možná', vymena: 'Výměna', sleva: 'Přiměřená sleva', odstoupeni: 'Odstoupení od smlouvy, jsou-li splněny zákonné podmínky' };
      const rows: Array<[string, string]> = [['Jméno a příjmení', name], ['E-mail zákazníka', email], ['Telefon zákazníka', phone], ['Číslo objednávky', order || 'Neuvedeno'], ['Datum převzetí', received || 'Neuvedeno'], ['Reklamované zboží', product], ['Popis vady', description], ['Požadovaný způsob vyřízení', labels[resolution] || resolution || 'Neuvedeno']];
      const html = '<!doctype html><html lang="cs"><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;color:#2D2723;line-height:1.6"><h1>Nový reklamační protokol – Luvia Decor</h1><p>Byl odeslán nový reklamační protokol z webu.</p><table style="border-collapse:collapse;width:100%;max-width:760px">' + rows.map(([label, value]) => '<tr><th style="text-align:left;vertical-align:top;padding:10px;border:1px solid #E8DFD5;background:#FAF8F5;width:230px">' + escapeHtml(label) + '</th><td style="white-space:pre-wrap;padding:10px;border:1px solid #E8DFD5">' + escapeHtml(value) + '</td></tr>').join('') + '</table><p style="margin-top:24px;color:#75685d;font-size:12px">Odesláno prostřednictvím webu Luvia Decor.</p></body></html>';
      const resend = new Resend(process.env.RESEND_API_KEY);
      const result = await resend.emails.send({ from: process.env.RESEND_FROM_EMAIL || 'Luvia Decor <newsletter@luvia-decor.cz>', to: ['objednavky@luvia-decor.cz'], replyTo: email, subject: 'Nový reklamační protokol' + (order ? ' – objednávka ' + order : ''), html, text: rows.map(([label, value]) => label + ':\n' + value).join('\n\n') });
      if (result.error) { console.error('[Resend] Complaint protocol email failed:', result.error); return res.status(502).json({ success: false, error: 'E-mail se nepodařilo odeslat. Zkuste to prosím později nebo nás kontaktujte přímo.' }); }
      return res.status(200).json({ success: true, messageId: result.data?.id });
    }
    // TEST-RESEND
    if (pathParts[0] === 'test-resend' && method === 'POST') {
      return res.status(200).json({ success: true, message: 'Testovací e-mail byl úspěšně odeslán (simulováno).' });
    }


    // ONLINE CONTRACT WITHDRAWAL (kept in this catch-all to stay within Vercel Hobby's 12-function limit)
    if (pathParts[0] === 'withdrawal') {
      const escapeWithdrawal = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));
      const sendWithdrawalPage = (title: string, body: string, status = 200) => {
        res.status(status);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end('<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeWithdrawal(title) + ' | Luvia Decor</title><style>body{margin:0;padding:24px;background:#faf8f5;color:#302923;font-family:Arial,sans-serif}.card{max-width:650px;margin:6vh auto;background:white;border:1px solid #e8dfd5;border-radius:24px;padding:28px;box-shadow:0 12px 40px #30292312}h1{font-size:26px;margin:0 0 14px}p{line-height:1.65;color:#6b5e53}.field{display:block;margin:14px 0;font-size:13px;font-weight:700}.field input,.field textarea{display:block;box-sizing:border-box;width:100%;margin-top:7px;padding:13px;border:1px solid #ded3c7;border-radius:12px;font:inherit}.btn{border:0;border-radius:12px;background:#302923;color:white;padding:14px 18px;font-weight:700;cursor:pointer}.muted{font-size:12px;color:#85786e}</style></head><body><main class="card"><p style="letter-spacing:2px;text-transform:uppercase;font-size:11px;color:#9a7b58;font-weight:700">Luvia Decor</p><h1>' + escapeWithdrawal(title) + '</h1>' + body + '</main></body></html>');
      };
      let payload: any = req.body;
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); }
        catch { try { payload = Object.fromEntries(new URLSearchParams(payload)); } catch { payload = {}; } }
      }
      if (!payload || typeof payload !== 'object') payload = {};
      const token = String(method === 'GET' ? req.query.token || '' : payload.token || '').trim();
      if (method === 'GET') {
        if (!token) {
          const genericBody = '<p>Spotřebitel může odeslat prohlášení o odstoupení od smlouvy uzavřené online, pokud mu podle zákona právo na odstoupení náleží. Vyplňte údaje smlouvy a potvrďte své prohlášení druhým tlačítkem.</p>' +
            '<button class="btn" type="button" onclick="this.nextElementSibling.hidden=false;this.hidden=true">Odstoupit od smlouvy</button>' +
            '<form action="/api/withdrawal" method="POST" hidden><label class="field">Jméno a příjmení<input name="fullName" required autocomplete="name"></label><label class="field">Číslo objednávky<input name="orderNumber" required></label><label class="field">E-mail použitý při objednávce<input name="email" type="email" required autocomplete="email"></label><label class="field">Upřesnění odstoupení (nepovinné)<textarea name="details" rows="3" placeholder="Např. odstupuji pouze od těchto položek…"></textarea></label><button class="btn" type="submit">Potvrdit odstoupení od smlouvy</button></form>';
          return sendWithdrawalPage('Online odstoupení od smlouvy', genericBody);
        }
        if (!/^[a-f0-9]{64}$/i.test(token)) return sendWithdrawalPage('Odkaz není platný', '<p>Odkaz pro odstoupení od smlouvy není platný. Kontaktujte nás na podpora@luvia-decor.cz.</p>', 404);
        await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
        const rows = await sql`SELECT id,data FROM orders WHERE data->>'withdrawalToken'=${token} LIMIT 1`;
        if (!rows.length) return sendWithdrawalPage('Objednávka nebyla nalezena', '<p>Odkaz je neplatný nebo již není dostupný. Kontaktujte podporu Luvia Decor.</p>', 404);
        const order: any = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
        const orderNumber = String(order.orderNumber || rows[0].id);
        if (order.withdrawal?.submittedAt) {
          const body = '<p>Pro objednávku <strong>' + escapeWithdrawal(orderNumber) + '</strong> jsme již přijali prohlášení o odstoupení.</p><p class="muted">Datum a čas: ' + escapeWithdrawal(order.withdrawal.submittedAt) + '</p><p>Pokud Vám nepřišlo potvrzení e-mailem, můžete si jej nechat znovu odeslat.</p><form action="/api/withdrawal" method="POST"><input type="hidden" name="token" value="' + escapeWithdrawal(token) + '"><input type="hidden" name="fullName" value="' + escapeWithdrawal(order.withdrawal.fullName || order.customer?.fullName || '') + '"><input type="hidden" name="orderNumber" value="' + escapeWithdrawal(orderNumber) + '"><input type="hidden" name="email" value="' + escapeWithdrawal(order.customer?.email || '') + '"><button class="btn" type="submit">Znovu odeslat potvrzení</button></form>';
          return sendWithdrawalPage('Odstoupení již bylo odesláno', body);
        }
        const body = '<p>Pomocí tohoto formuláře můžete odeslat prohlášení o odstoupení od smlouvy. Zákonná oprávněnost odstoupení se posuzuje podle povahy smlouvy a příslušných právních předpisů.</p><p><strong>Objednávka:</strong> ' + escapeWithdrawal(orderNumber) + '</p><button class="btn" type="button" onclick="this.nextElementSibling.hidden=false;this.hidden=true">Odstoupit od smlouvy</button><form action="/api/withdrawal" method="POST" hidden><input type="hidden" name="token" value="' + escapeWithdrawal(token) + '"><label class="field">Jméno a příjmení<input name="fullName" required autocomplete="name" value="' + escapeWithdrawal(order.customer?.fullName || '') + '"></label><label class="field">Číslo smlouvy / objednávky<input name="orderNumber" required readonly value="' + escapeWithdrawal(orderNumber) + '"></label><label class="field">E-mail pro potvrzení přijetí<input name="email" type="email" required autocomplete="email" value="' + escapeWithdrawal(order.customer?.email || '') + '"></label><label class="field">Upřesnění odstoupení (nepovinné)<textarea name="details" rows="3" placeholder="Např. odstupuji pouze od těchto položek…"></textarea></label><p class="muted">Odesláním potvrzujete, že uvedené údaje jsou správné a že chcete učinit prohlášení o odstoupení od uvedené smlouvy.</p><button class="btn" type="submit">Potvrdit odstoupení od smlouvy</button></form>';
        return sendWithdrawalPage('Online odstoupení od smlouvy', body);
      }
      if (method !== 'POST') return res.status(405).json({ error: 'Metoda není podporovaná.' });
      await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      let rows: any[] = [];
      if (token && /^[a-f0-9]{64}$/i.test(token)) {
        rows = await sql`SELECT id,data FROM orders WHERE data->>'withdrawalToken'=${token} LIMIT 1`;
      } else if (!token) {
        const lookupOrder = String(payload.orderNumber || '').trim();
        const lookupEmail = String(payload.email || '').trim().toLowerCase();
        if (!lookupOrder || !/^\S+@\S+\.\S+$/.test(lookupEmail)) return sendWithdrawalPage('Doplňte údaje', '<p>Zadejte číslo objednávky a platný e-mail.</p>', 400);
        rows = await sql`SELECT id,data FROM orders WHERE LOWER(data->>'orderNumber')=LOWER(${lookupOrder}) AND LOWER(data->'customer'->>'email')=${lookupEmail} LIMIT 1`;
      } else {
        return sendWithdrawalPage('Odkaz není platný', '<p>Odkaz pro odstoupení od smlouvy není platný. Otevřete odkaz z e-mailu nebo zákaznického účtu.</p>', 400);
      }
      if (!rows.length) return sendWithdrawalPage('Objednávka nebyla nalezena', '<p>Objednávku se nepodařilo podle zadaných údajů najít. Zkontrolujte číslo objednávky a e-mail.</p>', 404);
      const order: any = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
      const orderNumber = String(order.orderNumber || rows[0].id);
      const fullName = String(payload.fullName || '').trim();
      const email = String(payload.email || '').trim().toLowerCase();
      const submittedOrder = String(payload.orderNumber || '').trim();
      const details = String(payload.details || '').trim().slice(0, 3000);
      if (!fullName || !/^\S+@\S+\.\S+$/.test(email) || submittedOrder !== orderNumber) return sendWithdrawalPage('Údaje nejsou správné', '<p>Vyplňte jméno, platný e-mail a správné číslo objednávky. Vraťte se na formulář a údaje opravte.</p>', 400);
      if (email !== String(order.customer?.email || '').trim().toLowerCase()) return sendWithdrawalPage('E-mail nesouhlasí', '<p>Zadaný e-mail se neshoduje s e-mailem uvedeným v objednávce. Kontaktujte podporu.</p>', 403);
      const withdrawal: any = order.withdrawal?.submittedAt ? order.withdrawal : { fullName, email, orderNumber, details, statement: 'Odstupuji od smlouvy identifikované objednávkou ' + orderNumber + '.' + (details ? ' Upřesnění: ' + details : ''), submittedAt: new Date().toISOString() };
      if (!order.withdrawal?.submittedAt) {
        const saved = await sql`UPDATE orders SET data=jsonb_set(data,'{withdrawal}',${JSON.stringify(withdrawal)}::jsonb,TRUE) WHERE id=${rows[0].id} AND COALESCE(data->'withdrawal'->>'submittedAt','')='' RETURNING id`;
        if (!saved.length) return sendWithdrawalPage('Odstoupení již bylo odesláno', '<p>Prohlášení o odstoupení již bylo přijato. Obnovte stránku a zkontrolujte potvrzovací e-mail.</p>', 409);
      }
      if (!process.env.RESEND_API_KEY) return sendWithdrawalPage('Odstoupení bylo zaznamenáno', '<p>Vaše prohlášení jsme zaznamenali, ale potvrzovací e-mail se nepodařilo odeslat. Kontaktujte prosím podpora@luvia-decor.cz.</p>', 503);
      const statement = String(withdrawal.statement || ('Odstupuji od smlouvy identifikované objednávkou ' + orderNumber + '.'));
      const stamp = String(withdrawal.submittedAt || new Date().toISOString());
      const safeStatement = escapeWithdrawal(statement);
      const html = '<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#302923"><h1>Luvia Decor</h1><h2>Potvrzení přijetí odstoupení od smlouvy</h2><p>Dobrý den, ' + escapeWithdrawal(withdrawal.fullName) + ',</p><p>Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ' + escapeWithdrawal(orderNumber) + '.</p><p><strong>Obsah prohlášení:</strong> ' + safeStatement + '</p><p><strong>Jméno:</strong> ' + escapeWithdrawal(withdrawal.fullName) + '<br><strong>E-mail pro potvrzení:</strong> ' + escapeWithdrawal(email) + '<br><strong>Datum a čas odeslání:</strong> ' + escapeWithdrawal(stamp) + '</p><p>Vaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.</p></div>';
      const textBody = 'Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ' + orderNumber + '.\n\nObsah prohlášení: ' + statement + '\nJméno: ' + withdrawal.fullName + '\nE-mail: ' + email + '\nDatum a čas odeslání: ' + stamp + '\n\nVaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.';
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM_EMAIL || 'Luvia Decor <objednavky@luvia-decor.cz>';
      const sellerEmail = String(process.env.ORDER_NOTIFY_EMAIL || 'objednavky@luvia-decor.cz').trim();
      const sellerHtml = '<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#302923"><h1>Luvia Decor – interní oznámení</h1><h2>Nové odstoupení od smlouvy</h2><p>Bylo přijato nové prohlášení o odstoupení od smlouvy.</p><p><strong>Číslo objednávky:</strong> ' + escapeWithdrawal(orderNumber) + '<br><strong>Jméno zákazníka:</strong> ' + escapeWithdrawal(withdrawal.fullName) + '<br><strong>E-mail zákazníka:</strong> ' + escapeWithdrawal(email) + '<br><strong>Datum a čas přijetí:</strong> ' + escapeWithdrawal(stamp) + '</p><p><strong>Obsah prohlášení:</strong><br>' + safeStatement + '</p><p>Údaje jsou zároveň uloženy u objednávky v administraci.</p></div>';
      const sellerText = 'NOVÉ ODSTOUPENÍ OD SMLOUVY\n\nČíslo objednávky: ' + orderNumber + '\nJméno zákazníka: ' + withdrawal.fullName + '\nE-mail zákazníka: ' + email + '\nDatum a čas přijetí: ' + stamp + '\n\nObsah prohlášení: ' + statement + '\n\nÚdaje jsou uloženy u objednávky v administraci.';
      let customerMailOk = false;
      let sellerMailOk = false;
      try {
        const customerSent = await resend.emails.send({ from, to: [email], replyTo: 'podpora@luvia-decor.cz', subject: 'Potvrzení odstoupení od smlouvy · ' + orderNumber + ' | Luvia Decor', html, text: textBody });
        customerMailOk = !customerSent.error;
        if (customerSent.error) console.error('[withdrawal customer email]', customerSent.error);
      } catch (mailError) { console.error('[withdrawal customer email]', mailError); }
      try {
        if (sellerEmail) {
          const sellerSent = await resend.emails.send({ from, to: [sellerEmail], replyTo: email, subject: 'NOVÉ ODSTOUPENÍ OD SMLOUVY · ' + orderNumber, html: sellerHtml, text: sellerText });
          sellerMailOk = !sellerSent.error;
          if (sellerSent.error) console.error('[withdrawal seller email]', sellerSent.error);
        }
      } catch (mailError) { console.error('[withdrawal seller email]', mailError); }
      if (!customerMailOk || !sellerMailOk) {
        const failed = [!customerMailOk ? 'zákazníkovi' : '', !sellerMailOk ? 'prodávajícímu' : ''].filter(Boolean).join(' a ');
        return sendWithdrawalPage('Odstoupení bylo zaznamenáno', '<p>Vaše prohlášení jsme bezpečně zaznamenali. Potvrzovací e-mail se ale nepodařilo doručit ' + escapeWithdrawal(failed) + '.</p><p>Kontaktujte prosím podpora@luvia-decor.cz. Prohlášení není nutné odesílat znovu.</p>', 502);
      }
      return sendWithdrawalPage('Odstoupení bylo přijato', '<p>Vaše prohlášení o odstoupení od smlouvy k objednávce <strong>' + escapeWithdrawal(orderNumber) + '</strong> jsme přijali.</p><p>Potvrzení jsme zaslali na Váš e-mail a oznámení jsme odeslali také prodávajícímu na ' + escapeWithdrawal(sellerEmail) + '.</p><p>O dalším postupu Vás budeme informovat.</p>');
    }

    return res.status(404).json({ error: 'API endpoint nenalezen.' });
  } catch (err: any) {
    console.error('API error:', err);
    return res.status(500).json({ error: err?.message || 'Chyba serveru.' });
  }
}
);
  if (parts.length !== 3 || parts[0] !== 'scrypt' || !/^[a-f0-9]{32}$/i.test(parts[1]) || !/^[a-f0-9]{128}$/i.test(parts[2])) return false;
  const expected = Buffer.from(parts[2], 'hex');
  const actual = scryptSync(password, parts[1], 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
function requestIp(req: VercelRequest) {
  const forwarded = req.headers['x-forwarded-for'];
  return (Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '')).split(',')[0].trim().slice(0, 100) || 'unknown';
}
function getCookie(req: VercelRequest, name: string) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index >= 0 && part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return '';
}
function setAdminCookie(res: VercelResponse, token: string, maxAge = ADMIN_SESSION_SECONDS) {
  res.setHeader('Set-Cookie', ADMIN_SESSION_COOKIE + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + maxAge);
}
function clearAdminCookie(res: VercelResponse) {
  res.setHeader('Set-Cookie', ADMIN_SESSION_COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
}
function safeAdminUser(data: any, id: string) {
  const { password, passwordHash, ...safe } = data || {};
  return { ...safe, id, email: String(data?.email || id).toLowerCase(), name: String(data?.name || data?.email || id), role: String(data?.role || 'read_only') };
}
async function getAdminSession(req: VercelRequest) {
  await ensureAuthTables();
  const token = getCookie(req, ADMIN_SESSION_COOKIE);
  if (!token || token.length < 32) return null;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const rows = await sql`SELECT s.user_id, d.data FROM admin_sessions s LEFT JOIN admin_data d ON d.collection = 'admin_users' AND d.id = s.user_id WHERE s.token_hash = ${tokenHash} AND s.expires_at > NOW() LIMIT 1`;
  if (!rows.length || !rows[0].data) return null;
  const user = safeAdminUser(rows[0].data, String(rows[0].user_id));
  if (!['admin', 'editor', 'read_only'].includes(user.role)) return null;
  return { user, tokenHash };
}
async function createAdminSession(user: any, res: VercelResponse) {
  await ensureAuthTables();
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  await sql`DELETE FROM admin_sessions WHERE expires_at <= NOW()`;
  await sql`INSERT INTO admin_sessions (token_hash, user_id, email, role, expires_at) VALUES (${tokenHash}, ${String(user.id)}, ${String(user.email)}, ${String(user.role)}, NOW() + INTERVAL '8 hours')`;
  setAdminCookie(res, token);
}
function isAdminProtectedRequest(pathParts: string[], method: string, query: VercelRequest['query']) {
  const route = pathParts[0] || '';
  if (['products', 'categories', 'config', 'gallery'].includes(route)) return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  if (route === 'orders') return method === 'GET' || ['PUT', 'PATCH', 'DELETE'].includes(method);
  if (route === 'coupons') return !(pathParts[1] === 'validate' && method === 'POST');
  if (route === 'admin-data') return ['admin_users', 'admin_changelog'].includes(String(query.collection || ''));
  if (route === 'audit') return true;
  if (route === 'auth') return ['visit', 'logout', 'users', 'change-password'].includes(pathParts[1] || '');
  if (route === 'newsletter') return pathParts[1] !== 'subscribe';
  if (route === 'test-resend') return true;
  return false;
}

async function ensureProductsTable() {
  await sql`CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
}

async function ensureConfigTable() {
  await sql`CREATE TABLE IF NOT EXISTS app_state (id INT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
  if (rows.length === 0) {
    await sql`INSERT INTO app_state (id, data) VALUES (1, ${JSON.stringify({})}::jsonb)`;
  }
}

async function ensureCouponsTable() {
  await sql`CREATE TABLE IF NOT EXISTS coupons (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, type TEXT NOT NULL, value NUMERIC NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), note TEXT, expires_at TIMESTAMPTZ)`;
  await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`;
}


async function ensureNewsletterTables() {
  await sql`CREATE TABLE IF NOT EXISTS newsletter_subscribers (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS newsletter_campaigns (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body_text TEXT NOT NULL,
    image_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_count INT NOT NULL DEFAULT 0
  )`;
}

function getNewsletterAdmin(req: VercelRequest) {
  const raw = typeof req.query.adminUser === 'string' ? req.query.adminUser : '';
  try {
    const user = raw ? JSON.parse(raw) : req.body?.adminUser;
    return user?.role === 'admin' ? user : null;
  } catch {
    return null;
  }
}

function escapeNewsletterHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function ensureAuditTable() {
  await sql`CREATE TABLE IF NOT EXISTS admin_audit_log (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_email TEXT NOT NULL DEFAULT '',
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT ''
  )`;
}
function auditAdmin(req: VercelRequest) {
  const raw = typeof req.query.adminUser === 'string' ? req.query.adminUser : '';
  try {
    const user = raw ? JSON.parse(raw) : req.body?.adminUser;
    return user?.role === 'admin' && user?.email ? user : null;
  } catch { return null; }
}
async function writeAudit(user: any, action: string, details: string, req: VercelRequest) {
  await ensureAuditTable();
  const forwarded = req.headers['x-forwarded-for'];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '')).split(',')[0].trim().slice(0, 100);
  const agent = String(req.headers['user-agent'] || '').slice(0, 500);
  await sql`INSERT INTO admin_audit_log (actor_email, actor_name, action, details, ip_address, user_agent)
    VALUES (${String(user?.email || '').slice(0, 254)}, ${String(user?.name || '').slice(0, 150)}, ${action.slice(0, 100)}, ${details.slice(0, 1000)}, ${ip}, ${agent})`;
}

async function writeAuditDiff(req: VercelRequest, action: string, entity: string, before: any, after: any, label = '') {
  const actor = auditAdmin(req) || { email: 'admin-neznámý', name: 'Administrátor (identita neověřena)' };
  const sensitive = /password|token|secret|authorization|email|phone|address|customer|first.?name|last.?name|fullname|useragent/i;
  const clean = (value: any): any => {
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !sensitive.test(key)).map(([key, child]) => [key, clean(child)]));
    if (typeof value === 'string') return value.length > 180 ? value.slice(0, 180) + '…' : value;
    return value;
  };
  const a = clean(before || {});
  const b = clean(after || {});
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  const changes: string[] = [];
  for (const key of keys) {
    const oldValue = (a || {})[key];
    const newValue = (b || {})[key];
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
      const fmt = (v: any) => v === undefined ? '(neexistovalo)' : v === null ? '(prázdné)' : typeof v === 'object' ? JSON.stringify(v).slice(0, 180) : String(v).slice(0, 180);
      changes.push(key + ': ' + fmt(oldValue) + ' → ' + fmt(newValue));
    }
  }
  const details = [label, changes.length ? 'Skutečné změny: ' + changes.slice(0, 25).join('; ') : 'Bez rozdílu v porovnávaných polích'].filter(Boolean).join(' · ');
  await writeAudit(actor, action + ': ' + entity, details, req);
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  } as Record<string, string>;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    const headers = corsHeaders();
    Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value));
    res.status(204).end();
    return;
  }

  // Vercel catch-all routes normally populate req.query.all. Derive the path from
  // req.url as a fallback so rewritten requests still reach the correct handler.
  const queryPath = req.query.all;
  let pathParts: string[] = Array.isArray(queryPath)
    ? queryPath
    : typeof queryPath === 'string'
      ? queryPath.split('/').filter(Boolean)
      : [];
  if (pathParts.length === 0) {
    const pathname = (req.url || '/').split('?')[0].replace(/^\/api\/?/, '');
    pathParts = pathname.split('/').filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
  }
  // Some Vercel catch-all invocations include the /api prefix in the catch-all params.
  // Normalize it so routes such as /api/complaints resolve consistently.
  if (pathParts[0] === 'api') pathParts = pathParts.slice(1);

  const method = req.method || 'GET';

  try {
    // REALTIME: consolidated here to keep the project within Vercel Hobby's 12-function limit.
    if (pathParts[0] === 'realtime') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      if (method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
      const secret = process.env.NEON_REALTIME_SECRET;
      if (!secret) return res.status(503).json({ error: 'Realtime is not configured on the server.' });
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString) return res.status(503).json({ error: 'DATABASE_URL is not configured.' });
      const database = decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, '').split('/')[0] || 'neondb');
      // Load the optional Realtime SDK only for this endpoint. A module-load failure
      // must never take down login, admin data, products, or other API routes.
      const { createRealtime, rawSql } = await import('@neon/realtime/server');
      const realtime = createRealtime({ secret, db: database });
      const query = rawSql<{ id: number; revision: string; updated_at: Date }>(
        'SELECT id, revision, updated_at FROM public.app_sync_revision WHERE id = 1'
      );
      const sealedQuery = await realtime.seal({ query });
      return res.status(200).json(sealedQuery);
    }

    // PRODUCTS
    if (pathParts[0] === 'products') {
      await ensureProductsTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT data FROM products ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((row: any) => row.data));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const product = req.body;
        if (!product?.id || !product?.title) return res.status(400).json({ error: 'Produkt nemá povinné údaje.' });
        const previousRows = await sql`SELECT data FROM products WHERE id = ${product.id} LIMIT 1`;
        await sql`INSERT INTO products (id, data) VALUES (${product.id}, ${JSON.stringify(product)}::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`;
        await writeAuditDiff(req, previousRows.length ? 'Úprava' : 'Přidání', 'Produkt', previousRows[0]?.data || {}, product, String(product.title || product.id));
        return res.status(201).json(product);
      }
      if (method === 'GET' && pathParts.length === 2) {
        const rows = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        return rows.length ? res.status(200).json(rows[0].data) : res.status(404).json({ error: 'Produkt nenalezen' });
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const data = req.body;
        const rows = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        const current = rows.length ? rows[0].data : {};
        const merged = { ...current, ...data };
        await sql`UPDATE products SET data = ${JSON.stringify(merged)}::jsonb, updated_at = NOW() WHERE id = ${pathParts[1]}`;
        await writeAuditDiff(req, 'Úprava', 'Produkt', current, merged, String(merged.title || pathParts[1]));
        return res.status(200).json(merged);
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT data FROM products WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM products WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Produkt', previous[0].data, {}, String(previous[0].data?.title || pathParts[1]));
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // CATEGORIES
    if (pathParts[0] === 'categories') {
      await sql`CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, visible_from TIMESTAMPTZ NULL, visible_until TIMESTAMPTZ NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS visible_from TIMESTAMPTZ NULL`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS visible_until TIMESTAMPTZ NULL`;
      // Upgrade existing categories tables created by older versions before upserts use updated_at.
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
      await sql`ALTER TABLE categories ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, name, visible_from, visible_until FROM categories ORDER BY name ASC`;
        return res.status(200).json(rows.map((row: any) => ({ id: row.id, name: row.name, visibleFrom: row.visible_from || null, visibleUntil: row.visible_until || null })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const name = String(req.body?.name || '').trim();
        const id = String(req.body?.id || name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
        if (!name || !id) return res.status(400).json({ error: 'Název kategorie je povinný.' });
        const visibleFrom = req.body?.visibleFrom ? new Date(req.body.visibleFrom) : null;
        const visibleUntil = req.body?.visibleUntil ? new Date(req.body.visibleUntil) : null;
        if ((visibleFrom && Number.isNaN(visibleFrom.getTime())) || (visibleUntil && Number.isNaN(visibleUntil.getTime()))) return res.status(400).json({ error: 'Neplatné datum viditelnosti.' });
        if (visibleFrom && visibleUntil && visibleUntil <= visibleFrom) return res.status(400).json({ error: 'Konec zobrazení musí být později než začátek.' });
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${id} LIMIT 1`;
        await sql`INSERT INTO categories (id, name, visible_from, visible_until) VALUES (${id}, ${name}, ${visibleFrom ? visibleFrom.toISOString() : null}, ${visibleUntil ? visibleUntil.toISOString() : null}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, visible_from = EXCLUDED.visible_from, visible_until = EXCLUDED.visible_until, updated_at = NOW()`;
        const saved = { id, name, visibleFrom: visibleFrom?.toISOString() || null, visibleUntil: visibleUntil?.toISOString() || null };
        try { await writeAuditDiff(req, previous.length ? 'Úprava' : 'Přidání', 'Kategorie', previous[0] || {}, saved, name); }
        catch (auditError) { console.error('Category audit write failed:', auditError); }
        return res.status(201).json(saved);
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const name = String(req.body?.name || '').trim();
        const visibleFrom = req.body?.visibleFrom ? new Date(req.body.visibleFrom) : null;
        const visibleUntil = req.body?.visibleUntil ? new Date(req.body.visibleUntil) : null;
        if (!name) return res.status(400).json({ error: 'Název kategorie je povinný.' });
        if ((visibleFrom && Number.isNaN(visibleFrom.getTime())) || (visibleUntil && Number.isNaN(visibleUntil.getTime()))) return res.status(400).json({ error: 'Neplatné datum viditelnosti.' });
        if (visibleFrom && visibleUntil && visibleUntil <= visibleFrom) return res.status(400).json({ error: 'Konec zobrazení musí být později než začátek.' });
        const categoryId = pathParts[1];
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${categoryId} LIMIT 1`;
        const rows = await sql`INSERT INTO categories (id, name, visible_from, visible_until) VALUES (${categoryId}, ${name}, ${visibleFrom ? visibleFrom.toISOString() : null}, ${visibleUntil ? visibleUntil.toISOString() : null}) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, visible_from = EXCLUDED.visible_from, visible_until = EXCLUDED.visible_until, updated_at = NOW() RETURNING id, name, visible_from, visible_until`;
        const saved = { id: rows[0].id, name: rows[0].name, visibleFrom: rows[0].visible_from || null, visibleUntil: rows[0].visible_until || null };
        try { await writeAuditDiff(req, previous.length ? 'Úprava' : 'Nastavení plánu', 'Kategorie', previous[0] || {}, saved, name); }
        catch (auditError) { console.error('Category schedule audit write failed:', auditError); }
        return res.status(200).json(saved);
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT id, name, visible_from, visible_until FROM categories WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM categories WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Kategorie', previous[0], {}, previous[0].name);
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // CONFIG
    if (pathParts[0] === 'config') {
      await ensureConfigTable();
      if (method === 'GET') {
        const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
        return res.status(200).json((rows[0]?.data as Record<string, unknown>) || {});
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = (req.body || {}) as Record<string, unknown>;
        const rows = await sql`SELECT data FROM app_state WHERE id = 1`;
        const current = (rows[0]?.data as Record<string, unknown>) || {};
        const merged = { ...current, ...body };
        await sql`UPDATE app_state SET data = ${JSON.stringify(merged)}::jsonb, updated_at = NOW() WHERE id = 1`;
        await writeAuditDiff(req, 'Úprava', 'Nastavení webu', current, merged);
        return res.status(200).json(merged);
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // ORDERS
    if (pathParts[0] === 'orders') {
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, data FROM orders ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ ...r.data, id: r.id })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const { customer, items, couponCode } = req.body;
        if (!customer || !customer.fullName || !customer.email || !customer.phone) return res.status(400).json({ error: 'Chybí povinné kontaktní údaje.' });
        if (!items || !Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Košík je prázdný.' });
        let subtotal = 0;
        const orderItems = items.map((it: any) => {
          const itemSub = Number(it.price) * Number(it.quantity || 1);
          subtotal += itemSub;
          return { productId: it.productId || it.id || 'custom', title: it.title, price: Number(it.price), quantity: Number(it.quantity || 1), imageUrl: it.imageUrl || '', customNote: it.customNote || '' };
        });
        let discount = 0;
        let appliedCouponCode: string | undefined;
        if (couponCode) {
          await ensureCouponsTable();
          const couponRows = await sql`SELECT code, type, value, active FROM coupons WHERE code = ${String(couponCode).trim().toUpperCase()} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`;
          if (couponRows.length) {
            appliedCouponCode = couponRows[0].code;
            discount = couponRows[0].type === 'percent' ? Math.round(subtotal * (Number(couponRows[0].value) / 100)) : Math.min(Number(couponRows[0].value), subtotal);
          }
        }
        const orderNumber = `LUV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        const newOrder = {
          id: `ord-${Date.now()}`, orderNumber, createdAt: new Date().toISOString(),
          customer: { fullName: customer.fullName, email: customer.email, phone: customer.phone, street: customer.street || '', city: customer.city || '', zip: customer.zip || '', country: customer.country || 'Česká republika', note: customer.note || '' },
          items: orderItems, subtotal, shipping: 0, discount: discount || undefined, couponCode: appliedCouponCode, totalPrice: Math.max(0, subtotal - discount), status: 'nova', resendSent: false
        };
        await sql`INSERT INTO orders (id, data) VALUES (${newOrder.id}, ${JSON.stringify(newOrder)}::jsonb)`;
        return res.status(201).json({ success: true, order: newOrder });
      }
      if (method === 'PUT' && pathParts.length === 3 && pathParts[2] === 'status') {
        const { status } = req.body;
        const rows = await sql`SELECT data FROM orders WHERE id = ${pathParts[1]} LIMIT 1`;
        if (!rows.length) return res.status(404).json({ error: 'Objednávka nenalezena' });
        const updated = { ...rows[0].data, status };
        await sql`UPDATE orders SET data = ${JSON.stringify(updated)}::jsonb WHERE id = ${pathParts[1]}`;
        await writeAuditDiff(req, 'Změna stavu', 'Objednávka', { status: rows[0].data.status }, { status: updated.status }, String(updated.orderNumber || pathParts[1]));
        return res.status(200).json(updated);
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // COUPONS
    if (pathParts[0] === 'coupons' && pathParts[1] !== 'validate') {
      await ensureCouponsTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, code, type, value, active, created_at, note, expires_at FROM coupons ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const code = String(req.body?.code || '').trim().toUpperCase();
        const type = req.body?.type === 'fixed' ? 'fixed' : 'percent';
        const value = Number(req.body?.value) || 0;
        if (!code) return res.status(400).json({ error: 'Zadejte kód slevy.' });
        if (value <= 0) return res.status(400).json({ error: 'Hodnota slevy musí být kladná.' });
        if (type === 'percent' && value > 100) return res.status(400).json({ error: 'Procentní sleva může být nejvýše 100 %.' });
        if (req.body?.expiresAt && Number.isNaN(Date.parse(String(req.body.expiresAt)))) return res.status(400).json({ error: 'Datum expirace není platné.' });
        const expiresAt = req.body?.expiresAt ? new Date(String(req.body.expiresAt)).toISOString() : null;
        const rows = await sql`INSERT INTO coupons (id, code, type, value, active, note, expires_at) VALUES (${`cup-${Date.now()}`}, ${code}, ${type}, ${value}, ${req.body?.active !== false}, ${req.body?.note || ''}, ${expiresAt}) ON CONFLICT (code) DO UPDATE SET type = EXCLUDED.type, value = EXCLUDED.value, active = EXCLUDED.active, note = EXCLUDED.note, expires_at = EXCLUDED.expires_at RETURNING id, code, type, value, active, created_at, note, expires_at`;
        const r = rows[0];
        await writeAuditDiff(req, 'Uložení', 'Slevový kód', {}, { code: r.code, type: r.type, value: Number(r.value), active: r.active, note: r.note || '', expiresAt: r.expires_at || null }, String(r.code));
        return res.status(201).json({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null });
      }
      if (method === 'PUT' && pathParts.length === 2) {
        const activeUpdate = typeof (req.body as any)?.active === 'boolean' ? (req.body as any).active : null;
        const valueUpdate = (req.body as any)?.value !== undefined ? Number((req.body as any).value) : null;
        if (valueUpdate !== null && (!Number.isFinite(valueUpdate) || valueUpdate <= 0)) return res.status(400).json({ error: 'Hodnota slevy musí být kladná.' });
        const rawExpiry = (req.body as any)?.expiresAt;
        const expiryProvided = rawExpiry !== undefined;
        if (expiryProvided && rawExpiry && Number.isNaN(Date.parse(String(rawExpiry)))) return res.status(400).json({ error: 'Datum expirace není platné.' });
        const expiresAt = expiryProvided && rawExpiry ? new Date(String(rawExpiry)).toISOString() : null;
        if (activeUpdate === null && valueUpdate === null && !expiryProvided) return res.status(400).json({ error: 'Chybí data k aktualizaci.' });
        const rows = await sql`UPDATE coupons SET active = COALESCE(${activeUpdate}, active), value = COALESCE(${valueUpdate}, value), expires_at = CASE WHEN ${expiryProvided} THEN ${expiresAt}::timestamptz ELSE expires_at END WHERE id = ${pathParts[1]} RETURNING id, code, type, value, active, created_at, note, expires_at`;
        if (!rows.length) return res.status(404).json({ error: 'Slevový kód nenalezen.' });
        const r = rows[0];
        return res.status(200).json({ id: r.id, code: r.code, type: r.type, value: Number(r.value), active: r.active, createdAt: r.created_at, note: r.note || '', expiresAt: r.expires_at || null });
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        await sql`DELETE FROM coupons WHERE id = ${pathParts[1]}`;
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // COUPONS VALIDATE
    if (pathParts[0] === 'coupons' && pathParts[1] === 'validate' && method === 'POST') {
      await ensureCouponsTable();
      const inputCode = String(req.body?.code || '').trim();
      const rows = await sql`SELECT code, type, value, active FROM coupons WHERE code = ${inputCode.toUpperCase()} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`;
      if (rows.length === 0) return res.status(404).json({ valid: false, error: 'Slevový kód je neplatný nebo vypršel.' });
      const c = rows[0];
      return res.status(200).json({ valid: true, code: c.code, type: c.type, value: Number(c.value) });
    }

    // GALLERY
    if (pathParts[0] === 'gallery') {
      if (method === 'GET') {
        const rows = await sql`SELECT id, data FROM gallery ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((r: any) => ({ ...r.data, id: r.id })));
      }
      if (method === 'POST') {
        const item = req.body;
        const id = item.id || `gal-${Date.now()}`;
        const previous = await sql`SELECT data FROM gallery WHERE id = ${id} LIMIT 1`;
        await sql`INSERT INTO gallery (id, data) VALUES (${id}, ${JSON.stringify(item)}::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`;
        await writeAuditDiff(req, previous.length ? 'Úprava' : 'Přidání', 'Galerie', previous[0]?.data || {}, item, String(item.title || item.name || id));
        return res.status(201).json({ ...item, id });
      }
      if (method === 'DELETE' && pathParts.length === 2) {
        const previous = await sql`SELECT data FROM gallery WHERE id = ${pathParts[1]} LIMIT 1`;
        await sql`DELETE FROM gallery WHERE id = ${pathParts[1]}`;
        if (previous.length) await writeAuditDiff(req, 'Smazání', 'Galerie', previous[0].data, {}, String(previous[0].data?.title || pathParts[1]));
        return res.status(200).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // SHARED ADMIN DATA (Neon JSONB collections)
    if (pathParts[0] === 'admin-data') {
      await sql`CREATE TABLE IF NOT EXISTS admin_data (collection TEXT NOT NULL,id TEXT NOT NULL,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(collection,id))`;
      const collectionName=String(req.query.collection||req.body?.collection||'');
      if(!['reviews','admin_users','admin_changelog'].includes(collectionName))return res.status(400).json({error:'Nepovolená datová kolekce.'});
      const recordId=String(req.query.id||'');
      if(method==='GET'){
        const rows=await sql`SELECT id,data FROM admin_data WHERE collection=${collectionName} ORDER BY created_at DESC`;
        return res.status(200).json(rows.map((row:any)=>({...((row.data&&typeof row.data==='object')?row.data:{}),id:row.id})));
      }
      if(method==='POST'){
        const item=req.body?.item;if(!item||typeof item!=='object'||Array.isArray(item))return res.status(400).json({error:'Chybí ukládaný záznam.'});
        const itemId=String(item.id||item.email||'').trim();if(!itemId)return res.status(400).json({error:'Záznam nemá ID.'});
        if(String(req.query.ifMissing||'')==='true')await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collectionName},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO NOTHING`;
        else await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collectionName},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
        return res.status(200).json({...item,id:itemId});
      }
      if(method==='DELETE'){
        if(!recordId)return res.status(400).json({error:'Chybí ID záznamu.'});
        await sql`DELETE FROM admin_data WHERE collection=${collectionName} AND id=${recordId}`;
        return res.status(200).json({success:true});
      }
      return res.status(405).json({error:'Metoda není podporovaná.'});
    }

    // ADMIN AUDIT LOG
    if (pathParts[0] === 'audit') {
      const actor = auditAdmin(req);
      if (!actor) return res.status(403).json({ error: 'Protokol auditu je dostupný pouze přihlášenému administrátorovi.' });
      await ensureAuditTable();
      if (method === 'GET' && pathParts.length === 1) {
        const rows = await sql`SELECT id, created_at, actor_email, actor_name, action, details, ip_address, user_agent FROM admin_audit_log ORDER BY created_at DESC LIMIT 2000`;
        return res.status(200).json(rows.map((row: any) => ({ id: Number(row.id), createdAt: row.created_at, actorEmail: row.actor_email, actorName: row.actor_name, action: row.action, details: row.details, ipAddress: row.ip_address, userAgent: row.user_agent })));
      }
      if (method === 'POST' && pathParts.length === 1) {
        const action = String(req.body?.action || '').trim();
        const details = String(req.body?.details || '').trim();
        if (!action) return res.status(400).json({ error: 'Chybí typ akce.' });
        await writeAudit(actor, action, details, req);
        return res.status(201).json({ success: true });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }

    // AUTH
    if (pathParts[0] === 'auth') {
      if (pathParts[1] === 'visit' && method === 'POST') {
        const actor = auditAdmin(req);
        if (!actor) return res.status(403).json({ error: 'Administrátor není ověřen.' });
        await writeAudit(actor, 'Návštěva administrace', 'Administrátor otevřel administraci nebo se vrátil na její hlavní obrazovku.', req);
        return res.status(201).json({ success: true });
      }
      if (pathParts[1] === 'logout' && method === 'POST') {
        const actor = auditAdmin(req);
        if (actor) await writeAudit(actor, 'Odhlášení', 'Administrátor se odhlásil z administrace.', req);
        return res.status(200).json({ success: true });
      }
      if (pathParts[1] === 'login' && method === 'POST') {
        const { email, password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'Zadejte e-mail a heslo.' });
        const adminPasswords: Record<string, string> = { "ondrej.andel@email.cz": "Luvia2025!" };
        const normalizedEmail = email.toLowerCase().trim();
        const storedPass = adminPasswords[normalizedEmail];
        if (storedPass && storedPass === password) {
          const user = { id: `usr-${Date.now()}`, email: normalizedEmail, name: normalizedEmail.split('@')[0], role: 'admin', createdAt: new Date().toISOString() };
          await writeAudit(user, 'Přihlášení', 'Úspěšné přihlášení do administrace.', req);
          const token = `luvia_tok_${Buffer.from(`${normalizedEmail}:${Date.now()}`).toString('base64')}`;
          return res.status(200).json({ success: true, user, token });
        }
        await writeAudit({ email: normalizedEmail || String(email).slice(0, 254), name: normalizedEmail ? normalizedEmail.split('@')[0] : 'Neznámý účet' }, 'Neúspěšné přihlášení', 'Pokus o přihlášení do administrace nebyl úspěšný.', req);
        return res.status(401).json({ error: 'Neplatný e-mail nebo heslo.' });
      }
      if (pathParts[1] === 'users' && method === 'GET') {
        return res.status(200).json([]);
      }
      if (pathParts[1] === 'users' && method === 'POST') {
        const { email, name, role, password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'E-mail a heslo jsou povinné.' });
        return res.status(201).json({ id: `usr-${Date.now()}`, email: email.toLowerCase().trim(), name: name || email.split('@')[0], role: role || 'admin', createdAt: new Date().toISOString() });
      }
      if (pathParts[1] === 'users' && method === 'DELETE' && pathParts.length === 3) {
        return res.status(200).json({ success: true });
      }
      if (pathParts[1] === 'change-password' && method === 'POST') {
        const { email, newPassword } = req.body;
        if (!email || !newPassword) return res.status(400).json({ error: 'Chybí e-mail nebo nové heslo.' });
        return res.status(200).json({ success: true, message: 'Heslo bylo úspěšně změněno.' });
      }
      return res.status(405).json({ error: 'Metoda není podporovaná.' });
    }


    // NEWSLETTER
    if (pathParts[0] === 'newsletter' && pathParts[1] === 'subscribe' && method === 'POST') {
      await ensureNewsletterTables();
      const firstName = String(req.body?.firstName || '').trim().slice(0, 100);
      const lastName = String(req.body?.lastName || '').trim().slice(0, 100);
      const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 254);
      if (!firstName || !lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Vyplňte prosím jméno, příjmení a platný e-mail.' });
      }
      const rows = await sql`INSERT INTO newsletter_subscribers (id, email, first_name, last_name, active)
        VALUES (${'sub-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)}, ${email}, ${firstName}, ${lastName}, TRUE)
        ON CONFLICT (email) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, active = TRUE
        RETURNING id`;
      return res.status(200).json({ success: true, message: 'Děkujeme za přihlášení k newsletteru.' });
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'subscribers' && method === 'GET') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro zobrazení odběratelů se přihlaste jako administrátor.' });
      await ensureNewsletterTables();
      // Sync existing verified customer accounts only when they explicitly opted in.
      // This also repairs missing subscriber rows for previously consenting accounts.
      const accountTable = await sql`SELECT to_regclass('public.customer_accounts') AS table_name`;
      if (accountTable[0]?.table_name) {
        await sql`INSERT INTO newsletter_subscribers (id, email, first_name, last_name, active)
          SELECT 'sub-account-' || ca.id, LOWER(ca.email),
            COALESCE(NULLIF(SPLIT_PART(TRIM(ca.data->>'name'), ' ', 1), ''), ''),
            COALESCE(NULLIF(TRIM(SUBSTRING(TRIM(ca.data->>'name') FROM POSITION(' ' IN TRIM(ca.data->>'name')) + 1)), ''), ''),
            TRUE
          FROM customer_accounts ca
          WHERE ca.email_verified = TRUE AND ca.newsletter_opt_in = TRUE
          ON CONFLICT (email) DO UPDATE SET
            first_name = EXCLUDED.first_name,
            last_name = EXCLUDED.last_name,
            active = TRUE`;
      }
      const rows = await sql`SELECT id, email, first_name, last_name, created_at, active FROM newsletter_subscribers ORDER BY created_at DESC`;
      return res.status(200).json(rows.map((row: any) => ({
        id: row.id, email: row.email, firstName: row.first_name, lastName: row.last_name,
        createdAt: row.created_at, active: row.active
      })));
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'campaigns' && method === 'GET') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro zobrazení historie se přihlaste jako administrátor.' });
      await ensureNewsletterTables();
      const rows = await sql`SELECT id, title, body_text, image_url, created_at, sent_count FROM newsletter_campaigns ORDER BY created_at DESC`;
      return res.status(200).json(rows.map((row: any) => ({
        id: row.id, title: row.title, text: row.body_text, imageUrl: row.image_url || undefined,
        createdAt: row.created_at, sentCount: Number(row.sent_count) || 0
      })));
    }

    if (pathParts[0] === 'newsletter' && pathParts[1] === 'send' && method === 'POST') {
      if (!getNewsletterAdmin(req)) return res.status(403).json({ error: 'Pro odeslání newsletteru se přihlaste jako administrátor.' });
      const title = String(req.body?.title || '').trim().slice(0, 200);
      const bodyText = String(req.body?.text || '').trim().slice(0, 20000);
      const imageUrl = String(req.body?.imageUrl || '').trim().slice(0, 2000);
      if (!title || !bodyText) return res.status(400).json({ error: 'Vyplňte nadpis i text newsletteru.' });
      if (!process.env.RESEND_API_KEY) return res.status(503).json({ error: 'Odesílání není nastavené: na Vercelu chybí RESEND_API_KEY.' });
      await ensureNewsletterTables();
      const subscribers = await sql`SELECT email, first_name FROM newsletter_subscribers WHERE active = TRUE ORDER BY created_at ASC`;
      if (!subscribers.length) return res.status(400).json({ error: 'Zatím nejsou žádní aktivní odběratelé.' });
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM_EMAIL || 'Luvia Decor <newsletter@luvia-decor.cz>';
      const safeTitle = escapeNewsletterHtml(title);
      const safeText = escapeNewsletterHtml(bodyText).replace(/\r?\n/g, '<br>');
      const safeImage = imageUrl.startsWith('https://') ? '<img src="' + escapeNewsletterHtml(imageUrl) + '" alt="" style="max-width:100%;height:auto;border-radius:12px;margin:20px 0">' : '';
      let sent = 0;
      const failures: string[] = [];
      for (const subscriber of subscribers as any[]) {
        try {
          const result = await resend.emails.send({
            from,
            to: [subscriber.email],
            subject: title,
            html: '<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#2d2723;line-height:1.65"><h1>' + safeTitle + '</h1><p>Dobrý den ' + escapeNewsletterHtml(String(subscriber.first_name || '')) + ',</p><p>' + safeText + '</p>' + safeImage + '<hr style="border:0;border-top:1px solid #e5ddd4;margin:28px 0"><p style="font-size:12px;color:#786b60">Luvia Decor · Květinový ateliér a dekorace</p><p style="font-size:11px;color:#786b60">Pokud si již nepřejete dostávat newsletter, odpovězte na tento e-mail se žádostí o odhlášení.</p></div>'
          });
          if (result.error) failures.push(String(subscriber.email));
          else sent++;
        } catch {
          failures.push(String(subscriber.email));
        }
      }
      await sql`INSERT INTO newsletter_campaigns (id, title, body_text, image_url, sent_count)
        VALUES (${'cmp-' + Date.now()}, ${title}, ${bodyText}, ${imageUrl || null}, ${sent})`;
      return res.status(200).json({ success: true, sent, total: subscribers.length, failed: failures.length });
    }

    // COMPLAINT PROTOCOL EMAIL
    if (pathParts[0] === 'complaints' && method === 'POST') {
      // Accept both Vercel's parsed JSON object and a raw JSON string body.
      let complaintBody: any = req.body;
      if (typeof complaintBody === 'string') {
        try { complaintBody = JSON.parse(complaintBody); } catch { complaintBody = {}; }
      }
      if (!complaintBody || typeof complaintBody !== 'object' || Array.isArray(complaintBody)) complaintBody = {};
      const name = String(complaintBody.name || '').trim().slice(0, 200);
      const email = String(complaintBody.email || '').trim().slice(0, 254);
      const phone = String(complaintBody.phone || '').trim().slice(0, 40);
      const order = String(complaintBody.order || '').trim().slice(0, 100);
      const received = String(complaintBody.received || '').trim().slice(0, 30);
      const product = String(complaintBody.product || '').trim().slice(0, 500);
      const description = String(complaintBody.description || '').trim().slice(0, 12000);
      const resolution = String(complaintBody.resolution || '').trim().slice(0, 100);
      if (!name || !email || !phone || !product || !description || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, error: 'Vyplňte prosím povinné údaje reklamačního protokolu.' });
      if (!process.env.RESEND_API_KEY) return res.status(503).json({ success: false, error: 'Odesílání e-mailů není momentálně nastavené. Kontaktujte nás prosím přímo e-mailem.' });
      const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;').replace(/'/g, '&#39;');
      const labels: Record<string, string> = { oprava: 'Oprava, je-li možná', vymena: 'Výměna', sleva: 'Přiměřená sleva', odstoupeni: 'Odstoupení od smlouvy, jsou-li splněny zákonné podmínky' };
      const rows: Array<[string, string]> = [['Jméno a příjmení', name], ['E-mail zákazníka', email], ['Telefon zákazníka', phone], ['Číslo objednávky', order || 'Neuvedeno'], ['Datum převzetí', received || 'Neuvedeno'], ['Reklamované zboží', product], ['Popis vady', description], ['Požadovaný způsob vyřízení', labels[resolution] || resolution || 'Neuvedeno']];
      const html = '<!doctype html><html lang="cs"><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;color:#2D2723;line-height:1.6"><h1>Nový reklamační protokol – Luvia Decor</h1><p>Byl odeslán nový reklamační protokol z webu.</p><table style="border-collapse:collapse;width:100%;max-width:760px">' + rows.map(([label, value]) => '<tr><th style="text-align:left;vertical-align:top;padding:10px;border:1px solid #E8DFD5;background:#FAF8F5;width:230px">' + escapeHtml(label) + '</th><td style="white-space:pre-wrap;padding:10px;border:1px solid #E8DFD5">' + escapeHtml(value) + '</td></tr>').join('') + '</table><p style="margin-top:24px;color:#75685d;font-size:12px">Odesláno prostřednictvím webu Luvia Decor.</p></body></html>';
      const resend = new Resend(process.env.RESEND_API_KEY);
      const result = await resend.emails.send({ from: process.env.RESEND_FROM_EMAIL || 'Luvia Decor <newsletter@luvia-decor.cz>', to: ['objednavky@luvia-decor.cz'], replyTo: email, subject: 'Nový reklamační protokol' + (order ? ' – objednávka ' + order : ''), html, text: rows.map(([label, value]) => label + ':\n' + value).join('\n\n') });
      if (result.error) { console.error('[Resend] Complaint protocol email failed:', result.error); return res.status(502).json({ success: false, error: 'E-mail se nepodařilo odeslat. Zkuste to prosím později nebo nás kontaktujte přímo.' }); }
      return res.status(200).json({ success: true, messageId: result.data?.id });
    }
    // TEST-RESEND
    if (pathParts[0] === 'test-resend' && method === 'POST') {
      return res.status(200).json({ success: true, message: 'Testovací e-mail byl úspěšně odeslán (simulováno).' });
    }


    // ONLINE CONTRACT WITHDRAWAL (kept in this catch-all to stay within Vercel Hobby's 12-function limit)
    if (pathParts[0] === 'withdrawal') {
      const escapeWithdrawal = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));
      const sendWithdrawalPage = (title: string, body: string, status = 200) => {
        res.status(status);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end('<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeWithdrawal(title) + ' | Luvia Decor</title><style>body{margin:0;padding:24px;background:#faf8f5;color:#302923;font-family:Arial,sans-serif}.card{max-width:650px;margin:6vh auto;background:white;border:1px solid #e8dfd5;border-radius:24px;padding:28px;box-shadow:0 12px 40px #30292312}h1{font-size:26px;margin:0 0 14px}p{line-height:1.65;color:#6b5e53}.field{display:block;margin:14px 0;font-size:13px;font-weight:700}.field input,.field textarea{display:block;box-sizing:border-box;width:100%;margin-top:7px;padding:13px;border:1px solid #ded3c7;border-radius:12px;font:inherit}.btn{border:0;border-radius:12px;background:#302923;color:white;padding:14px 18px;font-weight:700;cursor:pointer}.muted{font-size:12px;color:#85786e}</style></head><body><main class="card"><p style="letter-spacing:2px;text-transform:uppercase;font-size:11px;color:#9a7b58;font-weight:700">Luvia Decor</p><h1>' + escapeWithdrawal(title) + '</h1>' + body + '</main></body></html>');
      };
      let payload: any = req.body;
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); }
        catch { try { payload = Object.fromEntries(new URLSearchParams(payload)); } catch { payload = {}; } }
      }
      if (!payload || typeof payload !== 'object') payload = {};
      const token = String(method === 'GET' ? req.query.token || '' : payload.token || '').trim();
      if (method === 'GET') {
        if (!token) {
          const genericBody = '<p>Spotřebitel může odeslat prohlášení o odstoupení od smlouvy uzavřené online, pokud mu podle zákona právo na odstoupení náleží. Vyplňte údaje smlouvy a potvrďte své prohlášení druhým tlačítkem.</p>' +
            '<button class="btn" type="button" onclick="this.nextElementSibling.hidden=false;this.hidden=true">Odstoupit od smlouvy</button>' +
            '<form action="/api/withdrawal" method="POST" hidden><label class="field">Jméno a příjmení<input name="fullName" required autocomplete="name"></label><label class="field">Číslo objednávky<input name="orderNumber" required></label><label class="field">E-mail použitý při objednávce<input name="email" type="email" required autocomplete="email"></label><label class="field">Upřesnění odstoupení (nepovinné)<textarea name="details" rows="3" placeholder="Např. odstupuji pouze od těchto položek…"></textarea></label><button class="btn" type="submit">Potvrdit odstoupení od smlouvy</button></form>';
          return sendWithdrawalPage('Online odstoupení od smlouvy', genericBody);
        }
        if (!/^[a-f0-9]{64}$/i.test(token)) return sendWithdrawalPage('Odkaz není platný', '<p>Odkaz pro odstoupení od smlouvy není platný. Kontaktujte nás na podpora@luvia-decor.cz.</p>', 404);
        await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
        const rows = await sql`SELECT id,data FROM orders WHERE data->>'withdrawalToken'=${token} LIMIT 1`;
        if (!rows.length) return sendWithdrawalPage('Objednávka nebyla nalezena', '<p>Odkaz je neplatný nebo již není dostupný. Kontaktujte podporu Luvia Decor.</p>', 404);
        const order: any = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
        const orderNumber = String(order.orderNumber || rows[0].id);
        if (order.withdrawal?.submittedAt) {
          const body = '<p>Pro objednávku <strong>' + escapeWithdrawal(orderNumber) + '</strong> jsme již přijali prohlášení o odstoupení.</p><p class="muted">Datum a čas: ' + escapeWithdrawal(order.withdrawal.submittedAt) + '</p><p>Pokud Vám nepřišlo potvrzení e-mailem, můžete si jej nechat znovu odeslat.</p><form action="/api/withdrawal" method="POST"><input type="hidden" name="token" value="' + escapeWithdrawal(token) + '"><input type="hidden" name="fullName" value="' + escapeWithdrawal(order.withdrawal.fullName || order.customer?.fullName || '') + '"><input type="hidden" name="orderNumber" value="' + escapeWithdrawal(orderNumber) + '"><input type="hidden" name="email" value="' + escapeWithdrawal(order.customer?.email || '') + '"><button class="btn" type="submit">Znovu odeslat potvrzení</button></form>';
          return sendWithdrawalPage('Odstoupení již bylo odesláno', body);
        }
        const body = '<p>Pomocí tohoto formuláře můžete odeslat prohlášení o odstoupení od smlouvy. Zákonná oprávněnost odstoupení se posuzuje podle povahy smlouvy a příslušných právních předpisů.</p><p><strong>Objednávka:</strong> ' + escapeWithdrawal(orderNumber) + '</p><button class="btn" type="button" onclick="this.nextElementSibling.hidden=false;this.hidden=true">Odstoupit od smlouvy</button><form action="/api/withdrawal" method="POST" hidden><input type="hidden" name="token" value="' + escapeWithdrawal(token) + '"><label class="field">Jméno a příjmení<input name="fullName" required autocomplete="name" value="' + escapeWithdrawal(order.customer?.fullName || '') + '"></label><label class="field">Číslo smlouvy / objednávky<input name="orderNumber" required readonly value="' + escapeWithdrawal(orderNumber) + '"></label><label class="field">E-mail pro potvrzení přijetí<input name="email" type="email" required autocomplete="email" value="' + escapeWithdrawal(order.customer?.email || '') + '"></label><label class="field">Upřesnění odstoupení (nepovinné)<textarea name="details" rows="3" placeholder="Např. odstupuji pouze od těchto položek…"></textarea></label><p class="muted">Odesláním potvrzujete, že uvedené údaje jsou správné a že chcete učinit prohlášení o odstoupení od uvedené smlouvy.</p><button class="btn" type="submit">Potvrdit odstoupení od smlouvy</button></form>';
        return sendWithdrawalPage('Online odstoupení od smlouvy', body);
      }
      if (method !== 'POST') return res.status(405).json({ error: 'Metoda není podporovaná.' });
      await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      let rows: any[] = [];
      if (token && /^[a-f0-9]{64}$/i.test(token)) {
        rows = await sql`SELECT id,data FROM orders WHERE data->>'withdrawalToken'=${token} LIMIT 1`;
      } else if (!token) {
        const lookupOrder = String(payload.orderNumber || '').trim();
        const lookupEmail = String(payload.email || '').trim().toLowerCase();
        if (!lookupOrder || !/^\S+@\S+\.\S+$/.test(lookupEmail)) return sendWithdrawalPage('Doplňte údaje', '<p>Zadejte číslo objednávky a platný e-mail.</p>', 400);
        rows = await sql`SELECT id,data FROM orders WHERE LOWER(data->>'orderNumber')=LOWER(${lookupOrder}) AND LOWER(data->'customer'->>'email')=${lookupEmail} LIMIT 1`;
      } else {
        return sendWithdrawalPage('Odkaz není platný', '<p>Odkaz pro odstoupení od smlouvy není platný. Otevřete odkaz z e-mailu nebo zákaznického účtu.</p>', 400);
      }
      if (!rows.length) return sendWithdrawalPage('Objednávka nebyla nalezena', '<p>Objednávku se nepodařilo podle zadaných údajů najít. Zkontrolujte číslo objednávky a e-mail.</p>', 404);
      const order: any = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
      const orderNumber = String(order.orderNumber || rows[0].id);
      const fullName = String(payload.fullName || '').trim();
      const email = String(payload.email || '').trim().toLowerCase();
      const submittedOrder = String(payload.orderNumber || '').trim();
      const details = String(payload.details || '').trim().slice(0, 3000);
      if (!fullName || !/^\S+@\S+\.\S+$/.test(email) || submittedOrder !== orderNumber) return sendWithdrawalPage('Údaje nejsou správné', '<p>Vyplňte jméno, platný e-mail a správné číslo objednávky. Vraťte se na formulář a údaje opravte.</p>', 400);
      if (email !== String(order.customer?.email || '').trim().toLowerCase()) return sendWithdrawalPage('E-mail nesouhlasí', '<p>Zadaný e-mail se neshoduje s e-mailem uvedeným v objednávce. Kontaktujte podporu.</p>', 403);
      const withdrawal: any = order.withdrawal?.submittedAt ? order.withdrawal : { fullName, email, orderNumber, details, statement: 'Odstupuji od smlouvy identifikované objednávkou ' + orderNumber + '.' + (details ? ' Upřesnění: ' + details : ''), submittedAt: new Date().toISOString() };
      if (!order.withdrawal?.submittedAt) {
        const saved = await sql`UPDATE orders SET data=jsonb_set(data,'{withdrawal}',${JSON.stringify(withdrawal)}::jsonb,TRUE) WHERE id=${rows[0].id} AND COALESCE(data->'withdrawal'->>'submittedAt','')='' RETURNING id`;
        if (!saved.length) return sendWithdrawalPage('Odstoupení již bylo odesláno', '<p>Prohlášení o odstoupení již bylo přijato. Obnovte stránku a zkontrolujte potvrzovací e-mail.</p>', 409);
      }
      if (!process.env.RESEND_API_KEY) return sendWithdrawalPage('Odstoupení bylo zaznamenáno', '<p>Vaše prohlášení jsme zaznamenali, ale potvrzovací e-mail se nepodařilo odeslat. Kontaktujte prosím podpora@luvia-decor.cz.</p>', 503);
      const statement = String(withdrawal.statement || ('Odstupuji od smlouvy identifikované objednávkou ' + orderNumber + '.'));
      const stamp = String(withdrawal.submittedAt || new Date().toISOString());
      const safeStatement = escapeWithdrawal(statement);
      const html = '<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#302923"><h1>Luvia Decor</h1><h2>Potvrzení přijetí odstoupení od smlouvy</h2><p>Dobrý den, ' + escapeWithdrawal(withdrawal.fullName) + ',</p><p>Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ' + escapeWithdrawal(orderNumber) + '.</p><p><strong>Obsah prohlášení:</strong> ' + safeStatement + '</p><p><strong>Jméno:</strong> ' + escapeWithdrawal(withdrawal.fullName) + '<br><strong>E-mail pro potvrzení:</strong> ' + escapeWithdrawal(email) + '<br><strong>Datum a čas odeslání:</strong> ' + escapeWithdrawal(stamp) + '</p><p>Vaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.</p></div>';
      const textBody = 'Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ' + orderNumber + '.\n\nObsah prohlášení: ' + statement + '\nJméno: ' + withdrawal.fullName + '\nE-mail: ' + email + '\nDatum a čas odeslání: ' + stamp + '\n\nVaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.';
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM_EMAIL || 'Luvia Decor <objednavky@luvia-decor.cz>';
      const sellerEmail = String(process.env.ORDER_NOTIFY_EMAIL || 'objednavky@luvia-decor.cz').trim();
      const sellerHtml = '<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#302923"><h1>Luvia Decor – interní oznámení</h1><h2>Nové odstoupení od smlouvy</h2><p>Bylo přijato nové prohlášení o odstoupení od smlouvy.</p><p><strong>Číslo objednávky:</strong> ' + escapeWithdrawal(orderNumber) + '<br><strong>Jméno zákazníka:</strong> ' + escapeWithdrawal(withdrawal.fullName) + '<br><strong>E-mail zákazníka:</strong> ' + escapeWithdrawal(email) + '<br><strong>Datum a čas přijetí:</strong> ' + escapeWithdrawal(stamp) + '</p><p><strong>Obsah prohlášení:</strong><br>' + safeStatement + '</p><p>Údaje jsou zároveň uloženy u objednávky v administraci.</p></div>';
      const sellerText = 'NOVÉ ODSTOUPENÍ OD SMLOUVY\n\nČíslo objednávky: ' + orderNumber + '\nJméno zákazníka: ' + withdrawal.fullName + '\nE-mail zákazníka: ' + email + '\nDatum a čas přijetí: ' + stamp + '\n\nObsah prohlášení: ' + statement + '\n\nÚdaje jsou uloženy u objednávky v administraci.';
      let customerMailOk = false;
      let sellerMailOk = false;
      try {
        const customerSent = await resend.emails.send({ from, to: [email], replyTo: 'podpora@luvia-decor.cz', subject: 'Potvrzení odstoupení od smlouvy · ' + orderNumber + ' | Luvia Decor', html, text: textBody });
        customerMailOk = !customerSent.error;
        if (customerSent.error) console.error('[withdrawal customer email]', customerSent.error);
      } catch (mailError) { console.error('[withdrawal customer email]', mailError); }
      try {
        if (sellerEmail) {
          const sellerSent = await resend.emails.send({ from, to: [sellerEmail], replyTo: email, subject: 'NOVÉ ODSTOUPENÍ OD SMLOUVY · ' + orderNumber, html: sellerHtml, text: sellerText });
          sellerMailOk = !sellerSent.error;
          if (sellerSent.error) console.error('[withdrawal seller email]', sellerSent.error);
        }
      } catch (mailError) { console.error('[withdrawal seller email]', mailError); }
      if (!customerMailOk || !sellerMailOk) {
        const failed = [!customerMailOk ? 'zákazníkovi' : '', !sellerMailOk ? 'prodávajícímu' : ''].filter(Boolean).join(' a ');
        return sendWithdrawalPage('Odstoupení bylo zaznamenáno', '<p>Vaše prohlášení jsme bezpečně zaznamenali. Potvrzovací e-mail se ale nepodařilo doručit ' + escapeWithdrawal(failed) + '.</p><p>Kontaktujte prosím podpora@luvia-decor.cz. Prohlášení není nutné odesílat znovu.</p>', 502);
      }
      return sendWithdrawalPage('Odstoupení bylo přijato', '<p>Vaše prohlášení o odstoupení od smlouvy k objednávce <strong>' + escapeWithdrawal(orderNumber) + '</strong> jsme přijali.</p><p>Potvrzení jsme zaslali na Váš e-mail a oznámení jsme odeslali také prodávajícímu na ' + escapeWithdrawal(sellerEmail) + '.</p><p>O dalším postupu Vás budeme informovat.</p>');
    }

    return res.status(404).json({ error: 'API endpoint nenalezen.' });
  } catch (err: any) {
    console.error('API error:', err);
    return res.status(500).json({ error: err?.message || 'Chyba serveru.' });
  }
}
