import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
import { Resend } from 'resend';
import { requireAdminSession } from '../server/admin-auth.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
const sql = neon(process.env.DATABASE_URL || '');
const ZASLAT_API = 'https://www.zaslat.cz/api/v1';
const ZASLAT_CARRIERS = ['PPL','DPD','GLS','WEDO','BALIKOVNA','ZASILKOVNA'];
const ZASLAT_PACKAGE = { weight: 5, width: 20, height: 20, length: 20 };
const ZASLAT_FUEL_SURCHARGE = 0.105;
const VAT_RATE = 0.21;
const FIXED_SHIPPING: Record<string, { pickup: number; address?: number }> = {
  BALIKOVNA: { pickup: 52, address: 88 }, DPD: { pickup: 85, address: 98 }, GLS: { pickup: 52 }, WEDO: { pickup: 57, address: 92 }, PPL: { pickup: 68 }, ZASILKOVNA: { pickup: 72, address: 99 }
};
const PPL_ALLOWED_CATEGORIES = ['doplňky & ostatní','vánoce','svíčky','umělé květiny & ostatní umělé','věnce','vázy & keramika & květináče'];
const normalizeCategory = (value: unknown) => String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const PPL_ALLOWED = new Set(PPL_ALLOWED_CATEGORIES.map(normalizeCategory));
const isPplAllowed = (items: any[]) => items.length > 0 && items.every((item:any) => PPL_ALLOWED.has(normalizeCategory(item.category)));
const finalShipping = (baseExVat: number) => baseExVat * (1 + ZASLAT_FUEL_SURCHARGE) * (1 + VAT_RATE);
const fixedShipping = (carrier: string, method: string, country: string, items: any[], shippingConfig?: any) => {
  const configuredKeys: string[] = Array.isArray(shippingConfig?._configuredCarrierKeys) ? shippingConfig._configuredCarrierKeys : [];
  if (shippingConfig?.carriers?.[carrier]?.enabled === false) return null;
  // A carrier missing from the saved admin config uses its default rates instead of being rejected.
  if (carrier === 'PPL' && !isPplAllowed(items)) return null;
  if (carrier === 'PENGUINBOX') { const carrierConfig = shippingConfig?.carriers?.PENGUINBOX; if (configuredKeys.length && !configuredKeys.includes('PENGUINBOX')) return null; if (method !== 'box' || carrierConfig?.boxEnabled === false) return null; const amount = carrierConfig?.box; return configuredKeys.includes('PENGUINBOX') && amount != null ? Math.max(0, Number(amount)) : 59; }
  if (carrier === 'ZASILKOVNA' && method === 'address') { const weight = items.reduce((sum:number, item:any) => sum + Math.max(0, Number(item.weight || 0)) * Math.max(1, Math.floor(Number(item.quantity) || 1)), 0); if (weight > 5) return null; }
  if (configuredKeys.includes(carrier)) {
    const carrierConfig = shippingConfig.carriers?.[carrier];
    const key = method === 'address' ? 'address' : method === 'box' ? 'box' : 'pickup_point';
    if ((method === 'address' && carrierConfig?.addressEnabled === false) || (method === 'pickup_point' && carrierConfig?.pickupEnabled === false && carrierConfig?.boxEnabled === false) || (method === 'box' && carrierConfig?.boxEnabled === false)) return null;
    const amount = carrierConfig?.[key];
    return amount == null || !Number.isFinite(Number(amount)) ? null : Math.max(0, Number(amount));
  }
  if (country === 'SK') { if (carrier !== 'ZASILKOVNA') return null; return method === 'address' ? 179 : 99; }
  const cfg = FIXED_SHIPPING[carrier]; if (!cfg) return null;
  const base = method === 'address' ? cfg.address : cfg.pickup;
  if (base == null) return null;
  return base;
};
const DEFAULT_SHIPPING = { carriers: { ...Object.fromEntries(ZASLAT_CARRIERS.map(c => [c, { enabled: true, address: FIXED_SHIPPING[c]?.address ?? 0, pickup_point: FIXED_SHIPPING[c]?.pickup ?? 0, box: FIXED_SHIPPING[c]?.pickup ?? 0 }])), EMAIL: { enabled: true, address: 0, pickup_point: 0, box: 0 }, PENGUINBOX: { enabled: true, address: 59, pickup_point: 59, box: 59 } } as any, skCarriers: { PACKETA_SK: { enabled: true, address: 179, pickup_point: 99, box: 99, codFee: 2 } }, codEnabled: true, personalPickup: { enabled: true, price: 0, label: 'Osobní odběr – Kroměříž' }, _configuredCarrierKeys: [] as string[] };
async function ensureTables() { await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`; await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT`; await sql`CREATE UNIQUE INDEX IF NOT EXISTS orders_idempotency_key_unique ON orders(idempotency_key) WHERE idempotency_key IS NOT NULL`; await sql`CREATE TABLE IF NOT EXISTS coupons (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, type TEXT NOT NULL, value NUMERIC NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), note TEXT, category_ids JSONB NOT NULL DEFAULT '[]'::jsonb, remaining_value NUMERIC)`; await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS category_ids JSONB NOT NULL DEFAULT '[]'::jsonb`; await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`; await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS remaining_value NUMERIC`; await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS security_code TEXT`; await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS max_uses INTEGER`; await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS uses_count INTEGER NOT NULL DEFAULT 0`; await sql`UPDATE coupons SET category_ids = '[]'::jsonb WHERE category_ids IS NULL`; await sql`UPDATE coupons SET remaining_value = value WHERE note = 'gift-voucher' AND remaining_value IS NULL`; }
async function ensureInventoryLedger() {
  await sql`CREATE TABLE IF NOT EXISTS inventory_movements (
    id BIGSERIAL PRIMARY KEY, product_id TEXT NOT NULL, sku TEXT, product_title TEXT,
    quantity_delta NUMERIC NOT NULL, quantity_before NUMERIC NOT NULL, quantity_after NUMERIC NOT NULL,
    reason TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual', reference_id TEXT,
    created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS inventory_movements_reference_unique ON inventory_movements(source,reference_id,product_id) WHERE reference_id IS NOT NULL`;
  await sql`CREATE INDEX IF NOT EXISTS inventory_movements_product_created_idx ON inventory_movements(product_id,created_at DESC)`;
  await sql`CREATE TABLE IF NOT EXISTS inventory_alerts (id TEXT PRIMARY KEY,order_id TEXT NOT NULL,product_id TEXT NOT NULL,sku TEXT,title TEXT NOT NULL,available NUMERIC NOT NULL,requested NUMERIC NOT NULL,projected NUMERIC NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),acknowledged_at TIMESTAMPTZ,acknowledged_by TEXT)`;
}

async function reserveOrderStock(items: any[], orderId: string) {
  const lines = items.filter(item => item.productId && item.productId !== 'custom').map(item => ({ product_id:String(item.productId), quantity:Math.max(1,Math.floor(Number(item.quantity)||1)) }));
  if (!lines.length) return { ok:true, missing:0, insufficient:0 };
  const rows = await sql`
    WITH requested AS (
      SELECT product_id,SUM(quantity)::numeric AS quantity
      FROM jsonb_to_recordset(${JSON.stringify(lines)}::jsonb) AS x(product_id text,quantity numeric)
      GROUP BY product_id
    ), locked AS MATERIALIZED (
      SELECT p.id,p.data, NULLIF(p.data->>'stockQuantity','')::numeric AS stock, r.quantity
      FROM requested r JOIN products p ON p.id=r.product_id
      FOR UPDATE OF p
    ), guard AS (
      SELECT (SELECT COUNT(*) FROM requested)-(SELECT COUNT(*) FROM locked) AS missing,
        COUNT(*) FILTER (WHERE stock IS NOT NULL AND stock<quantity) AS insufficient
      FROM locked
    ), updated AS (
      UPDATE products p SET
        data=jsonb_set(jsonb_set(p.data,'{stockQuantity}',to_jsonb(l.stock-l.quantity),true),'{inStock}',to_jsonb(l.stock-l.quantity>0),true),
        updated_at=NOW()
      FROM locked l CROSS JOIN guard g
      WHERE p.id=l.id AND l.stock IS NOT NULL AND g.missing=0 AND g.insufficient=0
      RETURNING p.id,p.data,l.stock AS previous_stock,l.quantity
    ), logged AS (
      INSERT INTO inventory_movements(product_id,sku,product_title,quantity_delta,quantity_before,quantity_after,reason,source,reference_id)
      SELECT u.id,u.data->>'sku',COALESCE(u.data->>'title',u.data->>'name'),-u.quantity,u.previous_stock,u.previous_stock-u.quantity,
        'Automatické odečtení při objednávce','order',${orderId}
      FROM updated u ON CONFLICT DO NOTHING RETURNING product_id
    )
    SELECT guard.missing,guard.insufficient,(SELECT COUNT(*) FROM updated) AS updated_count,
      COALESCE((SELECT json_agg(json_build_object(
        'productId',l.id,'title',COALESCE(l.data->>'title',l.data->>'name','Produkt'),
        'sku',COALESCE(l.data->>'sku',''),'available',l.stock,'requested',l.quantity,
        'projected',l.stock-l.quantity
      )) FROM locked l WHERE l.stock IS NOT NULL AND l.stock<l.quantity),'[]'::json) AS shortages
    FROM guard
  `;
  const result = rows[0] || { missing:0, insufficient:0, updated_count:0, shortages:[] };
  return { ok:Number(result.missing)===0 && Number(result.insufficient)===0, missing:Number(result.missing), insufficient:Number(result.insufficient), updated:Number(result.updated_count), shortages:result.shortages || [] };
}

async function sendInventoryShortageAlert(orderId:string, shortages:any[]) {
  if(!shortages.length) return;
  const apiKey=process.env.RESEND_API_KEY;
  if(!apiKey) { console.error('Inventory shortage alert not sent: missing RESEND_API_KEY', {orderId,shortages}); return; }
  const esc=(value:any)=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]||ch));
  const rows=shortages.map(item=>`<tr><td style="padding:10px;border-bottom:1px solid #eee">${esc(item.title)}<br><small>SKU: ${esc(item.sku||'—')} · ID: ${esc(item.productId)}</small></td><td style="padding:10px;text-align:center">${Number(item.available)} ks</td><td style="padding:10px;text-align:center">${Number(item.requested)} ks</td><td style="padding:10px;text-align:center;color:#b42318;font-weight:700">${Number(item.projected)} ks</td></tr>`).join('');
  const resend=new Resend(apiKey);
  const result=await resend.emails.send({
    from:'Luvia Decor <objednavky@luvia-decor.cz>',
    to:'objednavky@luvia-decor.cz',
    subject:`URGENTNÍ: Nedostatečný sklad při objednávce ${orderId}`,
    html:`<div style="font-family:Arial,sans-serif;color:#302923;max-width:760px;margin:auto"><h2 style="color:#b42318">Upozornění na nedostatečnou skladovou zásobu</h2><p>Objednávka ${esc(orderId)} by způsobila záporný sklad. Objednávka byla z bezpečnostních důvodů odmítnuta a zásoby nebyly odečteny.</p><table style="width:100%;border-collapse:collapse"><thead><tr><th align="left">Produkt</th><th>Dostupné</th><th>Požadováno</th><th>Výsledek</th></tr></thead><tbody>${rows}</tbody></table><p>Čas: ${new Date().toLocaleString('cs-CZ',{timeZone:'Europe/Prague'})}</p></div>`
  });
  if(result?.error) throw new Error(result.error.message||'E-mailové upozornění se nepodařilo odeslat.');
}

async function restoreOrderStock(orderId: string) {
  await sql`
    WITH deducted AS (
      SELECT product_id,SUM(-quantity_delta)::numeric AS quantity
      FROM inventory_movements WHERE source='order' AND reference_id=${orderId} AND quantity_delta<0
      GROUP BY product_id
    ), claimed AS (
      INSERT INTO inventory_movements(product_id,sku,product_title,quantity_delta,quantity_before,quantity_after,reason,source,reference_id)
      SELECT p.id,p.data->>'sku',COALESCE(p.data->>'title',p.data->>'name'),d.quantity,
        COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0),
        COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0)+d.quantity,
        'Vrácení zásoby po neuložené objednávce','order_restore',${orderId}
      FROM deducted d JOIN products p ON p.id=d.product_id
      ON CONFLICT DO NOTHING RETURNING product_id,quantity_delta
    ), updated AS (
      UPDATE products p SET
        data=jsonb_set(jsonb_set(p.data,'{stockQuantity}',to_jsonb(COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0)+c.quantity_delta),true),'{inStock}',to_jsonb(COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0)+c.quantity_delta>0),true),
        updated_at=NOW()
      FROM claimed c WHERE p.id=c.product_id RETURNING p.id
    ) SELECT COUNT(*) AS restored FROM updated
  `;
}

async function getShippingConfig(): Promise<any> {
  try {
    await sql`CREATE TABLE IF NOT EXISTS app_state (id INT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    const rows = await sql`SELECT data FROM app_state WHERE id = 1 LIMIT 1`;
    const saved = rows[0]?.data?.shipping;
    if (!saved) return DEFAULT_SHIPPING;
    const canonical = (name: string) => {
      const key = normalizeCategory(name);
      if (key === 'zasilkovna' || key === 'packeta-sk' || key === 'packeta') return 'ZASILKOVNA';
      if (key === 'balikovna' || key === 'balikovna-cr') return 'BALIKOVNA';
      if (key === 'one-by-allegro' || key === 'wedo') return 'WEDO';
      if (key === 'penguinbox') return 'PENGUINBOX';
      return String(name).toUpperCase();
    };
    const merged: Record<string, any> = { ...DEFAULT_SHIPPING.carriers };
    const configuredKeys: string[] = [];
    Object.entries(saved.carriers || {}).forEach(([name, cfg]: [string, any]) => {
      const key = canonical(name);
      configuredKeys.push(key);
      merged[key] = cfg;
    });
    const carriers = Object.fromEntries(Object.entries(merged).map(([name, cfg]: [string, any]) => [name, {
      enabled: cfg?.enabled !== false,
      address: Math.max(0, Number(cfg?.address ?? DEFAULT_SHIPPING.carriers[name]?.address ?? 0)),
      pickup_point: Math.max(0, Number(cfg?.pickup_point ?? cfg?.pickupPoint ?? DEFAULT_SHIPPING.carriers[name]?.pickup_point ?? 0)),
      box: Math.max(0, Number(cfg?.box ?? cfg?.pickup_point ?? cfg?.pickupPoint ?? DEFAULT_SHIPPING.carriers[name]?.box ?? 0)),
      codFee: Math.max(0, Number(cfg?.codFee ?? 0)),
      codFeeAddress: Math.max(0, Number(cfg?.codFeeAddress ?? cfg?.codFee ?? 0)),
      codFeePickup: Math.max(0, Number(cfg?.codFeePickup ?? cfg?.codFee ?? 0)),
      addressEnabled: cfg?.addressEnabled !== false,
      pickupEnabled: cfg?.pickupEnabled !== false,
      boxEnabled: cfg?.boxEnabled !== false,
      codAddressEnabled: cfg?.codAddressEnabled !== false,
      codPickupEnabled: cfg?.codPickupEnabled !== false,
    }]));
    const normalizeCountryMap = (raw: any) => Object.fromEntries(Object.entries(raw || {}).map(([name, cfg]: [string, any]) => [String(name).toUpperCase(), { enabled: cfg?.enabled !== false, address: Math.max(0, Number(cfg?.address ?? 0)), pickup_point: Math.max(0, Number(cfg?.pickup_point ?? cfg?.pickupPoint ?? 0)), box: Math.max(0, Number(cfg?.box ?? cfg?.pickup_point ?? 0)), codFee: Math.max(0, Number(cfg?.codFee ?? 0)), codFeeAddress: Math.max(0, Number(cfg?.codFeeAddress ?? cfg?.codFee ?? 0)), codFeePickup: Math.max(0, Number(cfg?.codFeePickup ?? cfg?.codFee ?? 0)), addressEnabled: cfg?.addressEnabled !== false, pickupEnabled: cfg?.pickupEnabled !== false, boxEnabled: cfg?.boxEnabled !== false, codAddressEnabled: cfg?.codAddressEnabled !== false, codPickupEnabled: cfg?.codPickupEnabled !== false }]));
    const skCarriers = normalizeCountryMap(saved.skCarriers || DEFAULT_SHIPPING.skCarriers);
    const deCarriers = normalizeCountryMap(saved.deCarriers || { DHL_DE: { enabled: false, address: 0, pickup_point: 0, box: 0 } });
    return { carriers, skCarriers, deCarriers, codEnabled: saved.codEnabled !== false, _configuredCarrierKeys: [...new Set(configuredKeys)], personalPickup: { enabled: saved.personalPickup?.enabled !== false, price: Math.max(0, Number(saved.personalPickup?.price ?? 0)), label: String(saved.personalPickup?.label || DEFAULT_SHIPPING.personalPickup.label) } };
  } catch { return DEFAULT_SHIPPING; }
}
function variableSymbol(orderNumber: string): string { return String(orderNumber || '').replace(/\D/g, ''); }
function escapeHtml(value: unknown): string { return String(value ?? '').replace(/[&<>\"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[char] || char)); }
function money(value: unknown): string { return Number(value || 0).toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function paymentQrUrl(order: any): string { const params = new URLSearchParams({ accountNumber: '5116553005', bankCode: '5500', amount: Number(order.totalPrice || 0).toFixed(2), currency: 'CZK', vs: String(order.variableSymbol || variableSymbol(order.orderNumber) || '').replace(/\D/g, ''), message: String(order.orderNumber || '').trim() }); return `https://api.paylibo.com/paylibo/generator/czech/image?${params.toString()}`; }
function emailLayout(title: string, content: string): string { return `<!doctype html><html lang="cs"><body style="margin:0;background:#f4f0eb;font-family:Arial,Helvetica,sans-serif;color:#302923"><div style="padding:32px 12px"><div style="max-width:680px;margin:0 auto;background:#fff;border:1px solid #e7dfd6;border-radius:20px;overflow:hidden;box-shadow:0 8px 30px rgba(45,39,35,.08)"><div style="background:#211c18;padding:28px 32px;text-align:center"><div style="font-size:26px;letter-spacing:5px;font-weight:700;color:#faf6f0">LUVIA DECOR</div><div style="margin-top:7px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#c5a880">Květinový ateliér &amp; dekorace</div></div><div style="padding:32px"><div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#b08f65;font-weight:700;margin-bottom:8px">${escapeHtml(title)}</div>${content}</div><div style="padding:24px 32px;background:#faf8f5;border-top:1px solid #eee5dc;text-align:center;color:#756b63;font-size:12px;line-height:1.8"><strong style="color:#302923">Luvia Decor</strong><br>Odpovědná osoba: Ladislav Pekárek<br>Adresa: U Rejdiště 3732/15, 767 01, Kroměříž<br>IČO: 29905061<br>Email: objednavky@luvia-decor.cz · podpora@luvia-decor.cz<br>Telefonní číslo: +420702345999</div></div></div></body></html>`; }
function itemsHtml(items: any[], shipping?: { carrier?: string; price?: number }): string { const productRows = items.map((item: any) => `<tr><td style="padding:12px;border-bottom:1px solid #eee"><strong>${escapeHtml(item.title)}</strong><br><span style="font-size:11px;color:#8b8178">ID produktu: ${escapeHtml(item.productId || item.id || 'neuvedeno')}</span></td><td style="padding:12px;border-bottom:1px solid #eee;text-align:center">${Number(item.quantity || 1)}</td><td style="padding:12px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(item.price)} Kč</td></tr>`).join(''); const carrierName = String(shipping?.carrier || '').trim() || 'Osobní odběr – Kroměříž'; const shippingRow = shipping ? `<tr><td style="padding:12px;border-bottom:1px solid #eee"><strong>Doprava (${escapeHtml(carrierName)})</strong></td><td style="padding:12px;border-bottom:1px solid #eee;text-align:center">1×</td><td style="padding:12px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(shipping.price)} Kč</td></tr>` : ''; return productRows + shippingRow || '<tr><td colspan="3" style="padding:12px;color:#777">Žádné položky</td></tr>'; }
async function sendOrderEmails(order: any): Promise<any> { const apiKey = process.env.RESEND_API_KEY; const customerEmail = String(order?.customer?.email || '').trim(); const sellerEmail = String(process.env.ORDER_NOTIFY_EMAIL || 'objednavky@luvia-decor.cz').trim(); if (!apiKey) throw new Error('Chybí RESEND_API_KEY ve Vercelu Environment Variables.'); if (!customerEmail) throw new Error('Objednávka nemá e-mail zákazníka.'); const resend = new Resend(apiKey); const customer = order.customer || {}; const items = Array.isArray(order.items) ? order.items : []; const delivery = order.delivery || {}; const pickupAddress = String(delivery.pickupPointAddress || delivery.pickupAddress || (delivery.pickupPoint && typeof delivery.pickupPoint === 'object' ? (delivery.pickupPoint.formattedAddress || delivery.pickupPoint.address || [delivery.pickupPoint.street, delivery.pickupPoint.zip, delivery.pickupPoint.city].filter(Boolean).join(', ')) : '') || '').trim(); const pickupLabel = String(delivery.pickupPoint || '').trim(); const pickupDetails = [pickupLabel, pickupAddress].filter(Boolean).join(' · '); const deliveryText = delivery.method === 'email' ? 'Emailem – dárkovou kartu odešle administrátor po zpracování objednávky' : delivery.method === 'personal_pickup' ? 'Osobní odběr – Kroměříž' : delivery.method === 'box' ? `Box – ${delivery.carrier || ''}: ${pickupDetails}` : delivery.method === 'pickup_point' ? `Výdejní místo – ${delivery.carrier || ''}: ${pickupDetails}` : `Doručení na adresu – ${delivery.carrier || ''}`; const paymentBlock = order.paymentMethod === 'cod_after_shipping' ? `<div style="margin-top:24px;padding:20px;background:#faf8f5;border:1px solid #eee5dc;border-radius:14px"><strong>Dobírka po zaplacení přepravy</strong><div style="font-size:13px;line-height:1.8">Zákazník předem hradí dopravu a dobírkový poplatek: <strong>${money(order.shippingPaidInAdvance || 0)} Kč</strong><br>Částka k úhradě dopravci při převzetí (zboží): <strong>${money(order.codAmount || 0)} Kč</strong><br>Variabilní symbol: <strong>${escapeHtml(order.variableSymbol || variableSymbol(order.orderNumber))}</strong><br>Poznámka pro příjemce: <strong>${escapeHtml(order.orderNumber)}</strong></div></div>` : `<div style="margin-top:24px;padding:20px;background:#faf8f5;border:1px solid #eee5dc;border-radius:14px"><div style="font-weight:700;margin-bottom:10px">Bankovní převod</div><div style="font-size:13px;line-height:1.8">Číslo účtu (ČR): <strong>5116553005/5500</strong><br>IBAN (zahraniční platby): <strong>CZ92 5500 0000 0051 1655 3005</strong><br>SWIFT/BIC: <strong>RZBCCZPP</strong><br>Variabilní symbol: <strong>${escapeHtml(order.variableSymbol || variableSymbol(order.orderNumber))}</strong><br>Částka: <strong>${money(order.totalPrice)} Kč</strong><br>Poznámka pro příjemce: <strong>${escapeHtml(order.orderNumber)}</strong></div><div style="text-align:center;margin-top:16px"><img src="${paymentQrUrl(order)}" width="220" height="220" alt="QR platba" style="display:inline-block;border:1px solid #e6ded5;border-radius:8px"></div></div>`; const common = `<div style="margin:18px 0;padding:16px;background:#faf8f5;border-radius:12px;font-size:13px;line-height:1.8"><strong>Objednávka:</strong> ${escapeHtml(order.orderNumber)}<br><strong>Doručení:</strong> ${escapeHtml(deliveryText)}</div><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr><th style="padding:10px;text-align:left;border-bottom:1px solid #ddd">Položka</th><th style="padding:10px">Ks</th><th style="padding:10px;text-align:right">Cena</th></tr></thead><tbody>${itemsHtml(items, { carrier: delivery.carrier, price: Number(order.shipping || 0) })}</tbody></table><p style="font-size:17px;text-align:right;margin:20px 0 0"><strong>Celkem: ${money(order.totalPrice)} Kč</strong></p>`; const customerHtml = emailLayout('Přijetí objednávky', `<h1 style="margin:0 0 12px;font-size:25px">Děkujeme za Vaši objednávku</h1><p style="font-size:15px;line-height:1.7">Dobrý den, ${escapeHtml(customer.fullName)},<br>Vaši objednávku jsme obdrželi jako návrh na uzavření smlouvy. Nyní ověříme dostupnost zboží, cenu a možnosti dodání. Smlouva vznikne až naším výslovným potvrzením e-mailem. Do té doby prosím neprovádějte platbu; platební údaje zašleme až po potvrzení objednávky.</p>${common}<p style="margin-top:24px;font-size:13px;color:#756b63">O dalším postupu Vás budeme informovat e-mailem.</p>`); const billing = customer.billingAddress || {}; const billingText = [billing.street, [billing.zip, billing.city].filter(Boolean).join(' '), billing.country].filter(Boolean).map(escapeHtml).join(', ') || 'Neuvedena'; const deliveryAddressText = [customer.street, [customer.zip, customer.city].filter(Boolean).join(' '), customer.country].filter(Boolean).map(escapeHtml).join(', ') || 'Neuvedena'; const sellerHtml = emailLayout('Nový návrh objednávky', `<h1 style="margin:0 0 12px;font-size:25px">Nový návrh objednávky ${escapeHtml(order.orderNumber)}</h1><p style="font-size:14px;line-height:1.7"><strong>Zákazník:</strong> ${escapeHtml(customer.fullName)}<br><strong>E-mail:</strong> ${escapeHtml(customer.email)}<br><strong>Telefon:</strong> ${escapeHtml(customer.phone)}<br><strong>Fakturační adresa:</strong> ${billingText}<br><strong>Dodací adresa:</strong> ${deliveryAddressText}<br><strong>Poznámka:</strong> ${escapeHtml(customer.note || '—')}</p>${common}${paymentBlock}`); const results = await Promise.allSettled([resend.emails.send({ from: 'Luvia Decor <objednavky@luvia-decor.cz>', to: customerEmail, replyTo: 'podpora@luvia-decor.cz', subject: `Přijetí návrhu objednávky · ${order.orderNumber} | Luvia Decor`, html: customerHtml }), resend.emails.send({ from: 'Luvia Decor <objednavky@luvia-decor.cz>', to: sellerEmail, subject: `NOVÝ NÁVRH OBJEDNÁVKY · ${order.orderNumber} | Luvia Decor`, html: sellerHtml })]); const failed = results.find((r: any) => r.status === 'rejected' || r.value?.error); if (failed) throw new Error(failed.status === 'rejected' ? failed.reason?.message : failed.value?.error?.message); return { customer: true, seller: true, sentAt: new Date().toISOString() }; }

async function zaslatRates(fromCountry: string, toCountry: string, packages: any[], deliveryBranch?: string) { const apiKey = process.env.ZASLAT_API_KEY; if (!apiKey) throw new Error('Chybí ZASLAT_API_KEY ve Vercelu.'); const body: any = { currency: 'CZK', pickup_date: new Date().toISOString().slice(0,10), from: { country: fromCountry }, to: { country: toCountry }, packages }; if (deliveryBranch) body.delivery_branch = deliveryBranch; const r = await fetch(`${ZASLAT_API}/rates/get`, { method:'POST', headers:{'Accept':'application/json','Content-Type':'application/json','X-Apikey':apiKey}, body:JSON.stringify(body) }); const d = await r.json().catch(()=>null); if (!r.ok || d?.status >= 400) throw new Error(d?.message || 'Zaslat API nevrátilo nabídku dopravy.'); return Array.isArray(d?.rates) ? d.rates : []; }


const TRELL_MAX_LINES = 500;
function trellAuthorized(req: VercelRequest): boolean {
  const expected = String(process.env.TRELL_SYNC_TOKEN || '');
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\\s+/i, '');
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected); const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}
function trellSkuCandidates(value: unknown): string[] {
  const sku = String(value ?? '').trim().toUpperCase();
  if (!sku) return [];
  return [...new Set(/^\\d+$/.test(sku) ? [sku, `X${sku}`] : [sku])];
}
async function ensureTrellLedger() {
  await sql`CREATE TABLE IF NOT EXISTS trell_sync_ledger (
    id BIGSERIAL PRIMARY KEY, document_type TEXT NOT NULL, document_id TEXT NOT NULL,
    line_key TEXT NOT NULL, sku TEXT NOT NULL, product_id TEXT NOT NULL,
    quantity_delta NUMERIC NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(document_type, document_id, line_key)
  )`;
}
async function handleTrellSync(req: VercelRequest, res: VercelResponse) {
  if (!trellAuthorized(req)) return res.status(401).json({ ok:false, error:'Neplatný nebo nenastavený synchronizační token.' });
  const body = req.body || {};
  if (body.action === 'orders') {
    const rows = await sql`SELECT id, data FROM orders WHERE COALESCE(data->>'status','') <> 'zruseno' ORDER BY created_at ASC LIMIT 200`;
    const orders:any[] = []; const blocked:any[] = [];
    for (const row of rows as any[]) {
      const order = row.data || {}; const items = Array.isArray(order.items) ? order.items : []; const lines:any[] = []; let complete = true;
      for (const item of items) {
        const productId = String(item.productId || item.id || '');
        const product = productId ? await sql`SELECT data FROM products WHERE id=${productId} LIMIT 1` : [];
        const sku = product[0]?.data?.sku ? String(product[0].data.sku) : '';
        if (!sku) { complete = false; blocked.push({ orderNumber:order.orderNumber || row.id, product:item.title || '', reason:'Produkt nemá vyplněné SKU.' }); }
        lines.push({ sku:sku || null, title:item.title || '', quantity:Number(item.quantity || 1) });
      }
      if (complete) orders.push({ orderId:String(row.id), orderNumber:String(order.orderNumber || row.id), createdAt:order.createdAt || null, customerName:order.customer?.fullName || '', lines, note:`E-shop Luvia Decor – objednávka ${order.orderNumber || row.id}` });
    }
    return res.status(200).json({ ok:true, format:'trell-order-feed-v1', message:'Datový JSON feed pro převod do importního formátu TRELL; nejde o potvrzený nativní import.', orders, blocked });
  }
  if (body.action !== 'inventory') return res.status(400).json({ ok:false, error:'Použijte action orders nebo inventory.' });
  const doc = body.document || {}; const type = String(doc.type || ''); const documentId = String(doc.id || doc.number || '').trim();
  const lines = Array.isArray(body.lines) ? body.lines : []; const mode = body.mode === 'apply' ? 'apply' : 'preview';
  if (!['receipt','issue'].includes(type)) return res.status(400).json({ok:false,error:'Typ dokladu musí být receipt nebo issue.'});
  if (!documentId) return res.status(400).json({ok:false,error:'Doklad musí mít číslo nebo ID.'});
  if (!lines.length || lines.length > TRELL_MAX_LINES) return res.status(400).json({ok:false,error:`Doklad musí obsahovat 1 až ${TRELL_MAX_LINES} položek.`});
  await ensureTrellLedger();
  const prepared:any[] = [];
  for (let i=0;i<lines.length;i++) {
    const line=lines[i] || {}; const sku=String(line.sku || line.code || '').trim().toUpperCase(); const quantity=Number(line.quantity);
    if (!sku || !Number.isFinite(quantity) || quantity<=0) { prepared.push({line:i,status:'invalid_line',reason:'Chybí SKU nebo kladné množství.'}); continue; }
    const candidates=trellSkuCandidates(sku);
    const matches=await sql`SELECT id,data FROM products WHERE UPPER(TRIM(COALESCE(data->>'sku',''))) = ANY(${candidates}::text[]) LIMIT 3`;
    if (!matches.length) { prepared.push({line:String(line.lineId ?? i+1),inputSku:sku,quantity,status:'unmatched'}); continue; }
    if (matches.length!==1) { prepared.push({line:String(line.lineId ?? i+1),inputSku:sku,quantity,status:'ambiguous'}); continue; }
    const product=matches[0].data; const delta=type==='receipt'?quantity:-quantity; const stock=Number(product.stockQuantity ?? 0);
    prepared.push({line:String(line.lineId ?? i+1),inputSku:sku,matchedSku:String(product.sku),productId:String(matches[0].id),title:String(product.title || product.name || ''),quantity,delta,currentStock:stock,resultingStock:stock+delta,status:stock+delta<0?'insufficient_stock':'ready'});
  }
  const seen=new Set<string>();
  for (const item of prepared) if (item.matchedSku) { if (seen.has(item.matchedSku)) item.status='duplicate_sku_line'; seen.add(item.matchedSku); }
  if (mode==='preview') return res.status(200).json({ok:true,mode:'preview',document:{type,id:documentId,date:doc.date || null},lines:prepared,canApply:prepared.length>0 && prepared.every(x=>x.status==='ready'),writesEnabled:process.env.TRELL_SYNC_WRITE_ENABLED==='true'});
  if (process.env.TRELL_SYNC_WRITE_ENABLED!=='true') return res.status(403).json({ok:false,error:'Zápis je vypnutý. Nejprve ověřte SKU a zálohu.'});
  if (prepared.some(x=>x.status!=='ready')) return res.status(409).json({ok:false,error:'Doklad obsahuje nevyřešené nebo neproveditelné položky. Nic nebylo zapsáno.',lines:prepared});
  const statements=prepared.map((item:any)=>sql`
    WITH target AS (
      SELECT id,COALESCE(NULLIF(data->>'stockQuantity','')::numeric,0) AS stock FROM products
      WHERE id=${item.productId} AND UPPER(TRIM(COALESCE(data->>'sku','')))=${item.matchedSku} FOR UPDATE
    ), claimed AS (
      INSERT INTO trell_sync_ledger(document_type,document_id,line_key,sku,product_id,quantity_delta)
      SELECT ${type},${documentId},${String(item.line)},${item.matchedSku},target.id,${item.delta}
      FROM target WHERE target.stock+${item.delta}>=0
      ON CONFLICT(document_type,document_id,line_key) DO NOTHING RETURNING product_id,quantity_delta
    ), updated AS (
      UPDATE products p SET data=jsonb_set(jsonb_set(p.data,'{stockQuantity}',to_jsonb(COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0)+claimed.quantity_delta),true),'{inStock}',to_jsonb(COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0)+claimed.quantity_delta>0),true),updated_at=NOW()
      FROM claimed WHERE p.id=claimed.product_id RETURNING p.id,p.data->>'sku' AS sku,p.data->>'stockQuantity' AS stock
    ) SELECT id,sku,stock FROM updated
  `);
  const results=await sql.transaction(statements);
  return res.status(200).json({ok:true,mode:'apply',document:{type,id:documentId},results:results.map((rows:any[],i:number)=>({line:prepared[i].line,status:rows?.length?'applied':'already_processed_or_stock_changed',...(rows?.[0] || {})}))});
}

async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    if (req.method === 'POST' && String(req.query.action || '') === 'trell-sync') { if (!await requireAdminSession(req, res, { write: true })) return; return await handleTrellSync(req, res); }
    if (req.method === 'POST' && String(req.query.action || '') === 'rates') { const { fromCountry='CZ', toCountry='CZ', packages=[ZASLAT_PACKAGE], deliveryBranch } = req.body || {}; const rates = await zaslatRates(String(fromCountry), String(toCountry), Array.isArray(packages) && packages.length ? packages : [ZASLAT_PACKAGE], deliveryBranch ? String(deliveryBranch) : undefined); return res.status(200).json({ rates, availableCarriers: [...new Set(rates.map((r:any) => String(r.carrier || '').trim()).filter(Boolean))], package: ZASLAT_PACKAGE }); }
    await ensureTables();
    await ensureInventoryLedger();
    if (req.method === 'POST' && String(req.query.action || '') === 'legacy-import') {
      if (!await requireAdminSession(req, res, { write: true })) return;
      const legacy = Array.isArray(req.body?.orders) ? req.body.orders : [];
      let imported = 0;
      for (const order of legacy) {
        if (!order?.id) continue;
        const rows = await sql`INSERT INTO orders (id,data,created_at) VALUES (${String(order.id)},${JSON.stringify(order)}::jsonb,${order.createdAt ? new Date(order.createdAt) : new Date()}) ON CONFLICT(id) DO NOTHING RETURNING id`;
        imported += rows.length;
      }
      return res.status(200).json({ success: true, imported, mode: 'insert-only' });
    }
    if (req.method === 'GET') { if (!await requireAdminSession(req, res)) return; const rows = await sql`SELECT id, data FROM orders ORDER BY created_at DESC`; return res.status(200).json(rows.map((row: any) => ({ ...(row.data || {}), id: row.id }))); }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Metoda není podporovaná.' });
    const { customer, items, couponCode, couponSecurityCode, couponApplied, delivery, paymentMethod } = req.body || {};
    const idempotencyKey = String(req.body?.idempotencyKey || '').trim().slice(0,120);
    if (idempotencyKey) { const existingOrder = await sql`SELECT id,data FROM orders WHERE idempotency_key=${idempotencyKey} LIMIT 1`; if (existingOrder.length) return res.status(200).json({ success:true, order:{ ...(existingOrder[0].data||{}), id:existingOrder[0].id } }); }
    if (!customer?.fullName || !customer?.email || !customer?.phone) return res.status(400).json({ error: 'Chybí povinné kontaktní údaje.' });
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Košík je prázdný.' });
    if (paymentMethod && !['bank_transfer','cod_after_shipping'].includes(paymentMethod)) return res.status(400).json({ error: 'Neplatný způsob platby.' });
    const shippingConfig = await getShippingConfig(); const deliveryMethod = String(delivery?.method || 'address'); const carrier = String(delivery?.carrier || '').toUpperCase(); const isEmailDelivery = deliveryMethod === 'email' && carrier === 'EMAIL';
    if (isEmailDelivery) { /* Digitální dárkové karty nemají přepravní náklady ani výdejní místo. */ }
    else if (deliveryMethod === 'personal_pickup') { if (!shippingConfig.personalPickup.enabled) return res.status(400).json({ error: 'Osobní odběr momentálně není dostupný.' }); }
    else { const countryValue = String(delivery?.country || customer.country || '').toUpperCase(); const countryKey = countryValue.includes('DE') || String(customer.country || '').toLowerCase().includes('něme') || String(customer.country || '').toLowerCase().includes('german') ? 'DE' : countryValue.includes('SK') || String(customer.country || '').toLowerCase().includes('slov') ? 'SK' : 'CZ'; const countryMap = countryKey === 'SK' ? (shippingConfig.skCarriers || {}) : countryKey === 'DE' ? (shippingConfig.deCarriers || {}) : shippingConfig.carriers; const carrierConfig = countryMap[carrier] || Object.entries(countryMap).find(([key]) => String(key).toUpperCase().replace(/[^A-Z0-9]/g,'') === carrier.replace(/[^A-Z0-9]/g,''))?.[1] as any || shippingConfig.carriers[carrier] || null; if (!carrierConfig || carrierConfig.enabled === false) return res.status(400).json({ error: 'Zvolený dopravce není dostupný.' }); if (!['address','pickup_point','box'].includes(deliveryMethod)) return res.status(400).json({ error: 'Neplatný způsob doručení.' }); if ((deliveryMethod === 'pickup_point' || deliveryMethod === 'box') && !String(delivery?.pickupPoint || '').trim()) return res.status(400).json({ error: 'Je nutné vybrat výdejní místo nebo box.' }); if (deliveryMethod === 'address' && (!String(customer.street || '').trim() || !String(customer.city || '').trim() || !String(customer.zip || '').trim())) return res.status(400).json({ error: 'Pro doručení na adresu je nutné vyplnit celou adresu.' }); if ((deliveryMethod === 'address' && carrierConfig.addressEnabled === false) || (deliveryMethod === 'pickup_point' && carrierConfig.pickupEnabled === false && carrierConfig.boxEnabled === false) || (deliveryMethod === 'box' && carrierConfig.boxEnabled === false)) return res.status(400).json({ error: 'Zvolený typ doručení je u tohoto přepravce vypnutý.' }); }
    let subtotal = 0;
    const orderItems = items.map((item: any) => { const price = Math.max(0, Number(item.price) || 0); const quantity = Math.max(1, Math.floor(Number(item.quantity) || 1)); subtotal += price * quantity; return { productId: item.productId || item.id || 'custom', title: String(item.title || ''), price, quantity, imageUrl: item.imageUrl || '', customNote: item.customNote || '', category: String(item.category || ''), weight: Number(item.weight || 0) }; });
    let shipping = 0; let codFee = 0;
    if (deliveryMethod === 'personal_pickup') { shipping = Math.max(0, Number(shippingConfig.personalPickup?.price || 0)); }
    else if (!isEmailDelivery) { const countryValue = String(delivery?.country || customer.country || '').toUpperCase(); const country = countryValue.includes('DE') || String(customer.country || '').toLowerCase().includes('něme') || String(customer.country || '').toLowerCase().includes('german') ? 'DE' : countryValue.includes('SK') || String(customer.country || '').toLowerCase().includes('slov') ? 'SK' : 'CZ'; const countryMap = country === 'SK' ? (shippingConfig.skCarriers || {}) : country === 'DE' ? (shippingConfig.deCarriers || {}) : shippingConfig.carriers; const fixed = fixedShipping(carrier, deliveryMethod, country, orderItems, {...shippingConfig, carriers:countryMap, _configuredCarrierKeys:Object.keys(countryMap || {})}); if (fixed == null) return res.status(400).json({ error: carrier === 'PPL' ? 'PPL je dostupné pouze pro vybrané kategorie.' : carrier === 'ZASILKOVNA' && deliveryMethod === 'address' ? 'Zásilkovna na adresu je dostupná pouze do 5 kg.' : 'Zvolený způsob dopravy není pro tuto objednávku dostupný.' }); shipping = fixed; }
    if (paymentMethod === 'cod_after_shipping') { const countryCode = String(delivery?.country || '').toUpperCase(); const countryMap = countryCode === 'SK' ? (shippingConfig.skCarriers || {}) : countryCode === 'DE' ? (shippingConfig.deCarriers || {}) : shippingConfig.carriers; const carrierSettings = countryMap[carrier] || Object.entries(countryMap).find(([key]) => String(key).toUpperCase().replace(/[^A-Z0-9]/g,'') === carrier.replace(/[^A-Z0-9]/g,''))?.[1] as any; if (shippingConfig.codEnabled === false || isEmailDelivery || deliveryMethod === 'personal_pickup' || !carrierSettings || carrierSettings.enabled === false || (deliveryMethod === 'address' ? carrierSettings.codAddressEnabled === false : carrierSettings.codPickupEnabled === false)) return res.status(400).json({ error: 'Dobírka po zaplacení přepravy není pro tento způsob doručení dostupná.' }); codFee = Math.max(0, Number((deliveryMethod === 'address' ? carrierSettings.codFeeAddress : carrierSettings.codFeePickup) ?? carrierSettings.codFee ?? delivery?.codFee ?? 0)); } let discount = 0; let appliedCouponCode: string | undefined; let voucherConsumed = 0; let voucherId: string | undefined; let shippingDiscount = 0; let couponUseId: string | undefined; let couponUseReserved = false;
    // Prázdné nebo pouze bílé znaky nesmí být považovány za zadaný slevový kód.
    const submittedCouponCode = String(couponCode ?? '').trim();
    if (couponApplied === true && submittedCouponCode) { const code = submittedCouponCode.toUpperCase(); const rows = await sql`SELECT id, code, type, value, active, note, category_ids, remaining_value, security_code, expires_at, max_uses, uses_count FROM coupons WHERE UPPER(TRIM(code)) = ${code} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) AND (max_uses IS NULL OR uses_count < max_uses) LIMIT 1`; if (!rows.length) return res.status(400).json({ error: 'Slevový kód je neplatný, deaktivovaný, vypršel nebo už dosáhl maximálního počtu použití.' }); const coupon = rows[0]; appliedCouponCode = coupon.code; if (coupon.note !== 'gift-voucher') couponUseId = String(coupon.id); if (String(coupon.note || '').startsWith('shipping-discount:')) { const discountType = String(coupon.note).split(':')[1] === 'percent' ? 'percent' : 'fixed'; shippingDiscount = discountType === 'percent' ? Math.min(shipping, Math.round(shipping * Number(coupon.value) / 100)) : Math.min(shipping, Number(coupon.value) || 0); shipping = Math.max(0, shipping - shippingDiscount); } else if (String(coupon.note || '').startsWith('free-shipping:') || coupon.type === 'shipping') { const bits = String(coupon.note || 'free-shipping:all').split(':'); const scope = bits[1] === 'carrier' ? 'carrier' : 'all'; const allowedCarrier = String(bits[2] || '').toUpperCase(); if (scope === 'carrier' && allowedCarrier !== carrier) return res.status(400).json({ error: `Tento kód platí pouze pro dopravce ${allowedCarrier}.` }); shippingDiscount = shipping; shipping = 0; } else { const categoryIds = Array.isArray(coupon.category_ids) ? coupon.category_ids.map(String) : []; const allowed = new Set(categoryIds.map(normalizeCategory)); const eligibleItems = allowed.size ? orderItems.filter((item: any) => allowed.has(normalizeCategory(item.category))) : orderItems; if (allowed.size && !eligibleItems.length) return res.status(400).json({ error: 'Tento slevový kód nelze použít na žádný produkt v košíku.' }); const eligibleSubtotal = eligibleItems.reduce((sum: number, item: any) => sum + item.price * item.quantity, 0); if (coupon.note === 'gift-voucher') { const suppliedSecurity = String(couponSecurityCode || '').trim().toUpperCase(); if (!suppliedSecurity || !coupon.security_code || String(coupon.security_code).trim().toUpperCase() !== suppliedSecurity) return res.status(403).json({ error: 'Bezpečnostní kód dárkové karty není správný.' }); const remaining = Number(coupon.remaining_value ?? coupon.value); if (remaining <= 0) return res.status(400).json({ error: 'Dárkový poukaz je již vyčerpán.' }); discount = Math.min(remaining, eligibleSubtotal); voucherConsumed = discount; voucherId = coupon.id; } else if (coupon.type === 'percent') discount = Math.min(eligibleSubtotal, Math.round(eligibleSubtotal * Number(coupon.value) / 100)); else discount = Math.min(eligibleSubtotal, Number(coupon.value) || 0); } }
    if (paymentMethod === 'cod_after_shipping') { const goodsValueForCod = Math.max(0, subtotal - discount); const codPriceBand = Math.max(1, Math.ceil(goodsValueForCod / 1000)); codFee = Math.max(0, codFee) * codPriceBand; }
    if (voucherId && voucherConsumed > 0) { const updated = await sql`UPDATE coupons SET remaining_value = GREATEST(0, COALESCE(remaining_value, value) - ${voucherConsumed}), active = CASE WHEN COALESCE(remaining_value, value) - ${voucherConsumed} <= 0 THEN FALSE ELSE active END WHERE id = ${voucherId} AND active = TRUE AND COALESCE(remaining_value, value) >= ${voucherConsumed} RETURNING remaining_value`; if (!updated.length) return res.status(409).json({ error: 'Dárkový poukaz byl mezitím použit. Zkontrolujte jeho zbývající hodnotu.' }); }
    const id = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`; const stockReservation = await reserveOrderStock(orderItems, id); if (!stockReservation.ok) { if (stockReservation.insufficient && Array.isArray(stockReservation.shortages) && stockReservation.shortages.length) { for (const shortage of stockReservation.shortages as any[]) { const alertId=`stock-alert-${id}-${String(shortage.productId).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,60)}`; await sql`INSERT INTO inventory_alerts(id,order_id,product_id,sku,title,available,requested,projected) VALUES (${alertId},${id},${String(shortage.productId)},${String(shortage.sku||'')},${String(shortage.title||'Produkt')},${Number(shortage.available)},${Number(shortage.requested)},${Number(shortage.projected)}) ON CONFLICT(id) DO NOTHING`; } try { await sendInventoryShortageAlert(id, stockReservation.shortages); } catch (alertError) { console.error('Inventory shortage email failed:', alertError); } } if (voucherId && voucherConsumed > 0) await sql`UPDATE coupons SET remaining_value = COALESCE(remaining_value, value) + ${voucherConsumed}, active = TRUE WHERE id = ${voucherId}`; return res.status(409).json({ error: stockReservation.missing ? 'Některá položka již není dostupná ve skladové evidenci. Obnovte košík a zkuste objednávku znovu.' : 'Požadované množství není skladem. Ateliér byl upozorněn. Upravte počet kusů v košíku.', stock: stockReservation }); } const orderNumber = `LUV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`; const vs = variableSymbol(orderNumber);
    const normalizedDelivery = deliveryMethod === 'personal_pickup' ? { method: 'personal_pickup' } : isEmailDelivery ? { method: 'email', carrier: 'EMAIL', country: String(delivery?.country || 'CZ'), shippingBaseExVat: 0, fuelSurchargeRate: 0, shippingIncludesVat: true } : { method: deliveryMethod, carrier, country: String(delivery?.country || (String(customer.country || '').toLowerCase().includes('slov') ? 'SK' : String(customer.country || '').toLowerCase().includes('něme') ? 'DE' : 'CZ')), ...(deliveryMethod === 'pickup_point' || deliveryMethod === 'box' ? { pickupPoint: String(delivery?.pickupPoint || '').trim(), ...(delivery?.pickupPointAddress ? { pickupPointAddress: String(delivery.pickupPointAddress).trim() } : {}), ...(delivery?.pickupPointId ? { pickupPointId: String(delivery.pickupPointId) } : {}) } : {}), ...(delivery?.zaslatPickupBranch ? { zaslatPickupBranch: String(delivery.zaslatPickupBranch), pickupPointCode: String(delivery.zaslatPickupBranch) } : {}), shippingPrice: Math.max(0, Number(delivery?.shippingPrice ?? shipping + shippingDiscount) || 0), shippingBaseExVat: deliveryMethod === 'address' ? FIXED_SHIPPING[carrier]?.address : FIXED_SHIPPING[carrier]?.pickup, fuelSurchargeRate: 10.5, shippingIncludesVat: true };
    const newOrder: any = { id, orderNumber, variableSymbol: vs, idempotencyKey: idempotencyKey || undefined, paymentMethod: paymentMethod || 'bank_transfer', createdAt: new Date().toISOString(), customer: { fullName: customer.fullName, email: customer.email, phone: customer.phone, street: customer.street || '', city: customer.city || '', zip: customer.zip || '', country: customer.country || 'Česká republika', billingAddress: { street: String(customer.billingAddress?.street || '').trim(), city: String(customer.billingAddress?.city || '').trim(), zip: String(customer.billingAddress?.zip || '').trim(), country: String(customer.billingAddress?.country || customer.country || 'Česká republika').trim() }, deliveryAddress: { street: String(customer.deliveryAddress?.street || customer.street || '').trim(), city: String(customer.deliveryAddress?.city || customer.city || '').trim(), zip: String(customer.deliveryAddress?.zip || customer.zip || '').trim(), country: String(customer.deliveryAddress?.country || customer.country || 'Česká republika').trim() }, note: customer.note || '' }, items: orderItems, subtotal, shipping, codFee: codFee || undefined, shippingPaidInAdvance: paymentMethod === 'cod_after_shipping' ? shipping + codFee : undefined, codAmount: paymentMethod === 'cod_after_shipping' ? Math.max(0, subtotal - discount) : undefined, shippingDiscount: shippingDiscount || undefined, discount: discount || undefined, couponCode: appliedCouponCode, giftVoucherUsed: voucherConsumed || undefined, totalPrice: Math.max(0, subtotal - discount + shipping + codFee), delivery: normalizedDelivery, withdrawalToken: randomBytes(32).toString('hex'), status: 'nova', emails: { customer: false, seller: false } };
    if (couponUseId) { const reserved = await sql`UPDATE coupons SET uses_count = uses_count + 1 WHERE id = ${couponUseId} AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) AND (max_uses IS NULL OR uses_count < max_uses) RETURNING uses_count`; if (!reserved.length) { await restoreOrderStock(id); if (voucherId && voucherConsumed > 0) await sql`UPDATE coupons SET remaining_value = COALESCE(remaining_value, value) + ${voucherConsumed}, active = TRUE WHERE id = ${voucherId}`; return res.status(409).json({ error: 'Tento slevový kód již dosáhl maximálního počtu použití. Obnovte košík a použijte jiný kód.' }); } couponUseReserved = true; }
    try { await sql`INSERT INTO orders (id, data, idempotency_key) VALUES (${id}, ${JSON.stringify(newOrder)}::jsonb, ${idempotencyKey || null})`; } catch (insertError) { await restoreOrderStock(id); if (couponUseReserved && couponUseId) await sql`UPDATE coupons SET uses_count = GREATEST(0, uses_count - 1) WHERE id = ${couponUseId}`; if (voucherId && voucherConsumed > 0) await sql`UPDATE coupons SET remaining_value = COALESCE(remaining_value, value) + ${voucherConsumed}, active = TRUE WHERE id = ${voucherId}`; if (idempotencyKey) { const existingOrder = await sql`SELECT id,data FROM orders WHERE idempotency_key=${idempotencyKey} LIMIT 1`; if (existingOrder.length) return res.status(200).json({ success:true, order:{ ...(existingOrder[0].data||{}), id:existingOrder[0].id } }); } throw insertError; }
    try { newOrder.emails = await sendOrderEmails(newOrder); } catch (emailError: any) { newOrder.emails = { customer: false, seller: false, error: emailError?.message || 'Odeslání e-mailu selhalo.', failedAt: new Date().toISOString() }; }
    await sql`UPDATE orders SET data = ${JSON.stringify(newOrder)}::jsonb WHERE id = ${id}`;
    return res.status(201).json({ success: true, order: newOrder });
  } catch (error: any) { console.error('Orders API error:', error); return res.status(500).json({ error: error?.message || 'Chyba serveru.' }); }
}
export default handler;
