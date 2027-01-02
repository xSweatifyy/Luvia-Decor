import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
import { Resend } from 'resend';
import { requireAdminSession } from '../server/admin-auth.js';

const sql = neon(process.env.DATABASE_URL || '');

// Inline the mail helper in this serverless function so Vercel Node ESM does not fail resolving an external TS module.

const labels: Record<string, string> = { nova:'Nová objednávka',zpracovava_se:'Objednávka se zpracovává',zaplaceno:'Objednávka zaplacena',u_prepravce:'Objednávka je u přepravce',odeslano:'Objednávka odeslána',dokonceno:'Objednávka dokončena',zruseno:'Objednávka zrušena' };
function esc(v: any) { return String(v ?? '').replace(/[&<>\"']/g, (c: string) => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[c] || c)); }
function formatMoney(v: any) { return Number(v ?? 0).toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function variableSymbol(order: any, id: string) { return String(order?.variableSymbol || order?.orderNumber || id || '').replace(/\D/g, ''); }
function paymentQrUrl(order: any, id: string, amount?: number) { const params = new URLSearchParams({ accountNumber:'5116553005',bankCode:'5500',amount:Number(amount ?? order?.totalPrice ?? 0).toFixed(2),currency:'CZK',vs:variableSymbol(order,id),message:String(order?.orderNumber || id || '').trim(),size:'220' }); return `https://api.paylibo.com/paylibo/generator/czech/image?${params.toString()}`; }
function shippingAmount(order: any, delivery: any) { const direct=[order?.shipping,delivery?.shipping,delivery?.price,delivery?.shippingPrice].map(Number).find(v=>Number.isFinite(v)); if(direct!==undefined)return direct; const method=String(delivery?.method||''); const carrier=String(delivery?.carrier||'').toUpperCase(); if(method==='personal_pickup')return 0; if(carrier==='UPS')return 356; if(carrier==='PENGUINBOX')return 59; if(carrier==='ZASILKOVNA'&&String(delivery?.country||'').toUpperCase()==='SK')return 0; const baseMap:any={BALIKOVNA:{pickup:52,address:88},DPD:{pickup:85,address:98},GLS:{pickup:52},WEDO:{pickup:57,address:92},PPL:{pickup:68},ZASILKOVNA:{pickup:72,address:99}}; const base=baseMap[carrier]?.[method==='address'?'address':'pickup']; return base===undefined?0:Number((base*1.105*1.21).toFixed(2)); }
function productsHtml(order: any) { const items=Array.isArray(order?.items)?order.items:[]; return items.map((item:any)=>{const qty=Number(item?.quantity||1);const unit=Number(item?.price||0);const line=unit*qty;return `<tr><td style="padding:10px;border-bottom:1px solid #eee"><strong>${esc(item?.title||'Produkt')}</strong></td><td style="padding:10px;border-bottom:1px solid #eee;text-align:center">${qty}×</td><td style="padding:10px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${formatMoney(line)} Kč</td></tr>`;}).join('')||'<tr><td colspan="3" style="padding:10px;color:#777">Žádné produkty</td></tr>'; }
function pickupAddressOf(delivery: any) { const p=delivery?.pickupPoint; const direct=delivery?.pickupPointAddress||delivery?.pickupAddress||delivery?.pickupPointFullAddress||delivery?.pickupAddressFull; if(direct)return String(direct).trim(); if(p&&typeof p==='object')return String(p.formattedAddress||p.address||[p.street,p.zip,p.city].filter(Boolean).join(', ')||'').trim(); return ''; }
function pickupLabelOf(delivery: any) { const p=delivery?.pickupPoint; if(p&&typeof p==='object')return String(p.name||p.label||p.title||p.placeName||'').trim(); return String(p||delivery?.pickupPointName||'').trim(); }

async function sendOrderStatusEmails(order: any, id: string, status: string) {
  if (!labels[status]) throw new Error('Chybí nebo je neplatný stav objednávky.');
  const apiKey=process.env.RESEND_API_KEY;
  if(!apiKey) throw new Error('Ve Vercelu chybí RESEND_API_KEY.');
  const to=String(order?.customer?.email||'').trim();
  const seller=String(process.env.ORDER_NOTIFY_EMAIL||'objednavky@luvia-decor.cz').trim();
  if(!to) throw new Error('Objednávka nemá e-mail zákazníka.');
  const resend=new Resend(apiKey); const label=labels[status]; const delivery=order?.delivery||{};
  const carrier=String(delivery?.carrier||order?.shippingCarrier||order?.carrier||'').trim()||'Doprava'; const vs=variableSymbol(order,id); const orderNo=String(order?.orderNumber||id); const shipping=shippingAmount(order,delivery); const total=Number(order?.totalPrice??0); const pickupAddress=pickupAddressOf(delivery); const pickupLabel=pickupLabelOf(delivery); const pickupDetails=[pickupLabel,pickupAddress].filter(Boolean).join(' · ');
  const deliveryText=delivery?.method==='personal_pickup'?'Osobní odběr – Kroměříž':delivery?.method==='box'?`Box – ${carrier}${pickupDetails?`: ${pickupDetails}`:''}`:delivery?.method==='pickup_point'?`Výdejní místo – ${carrier}${pickupDetails?`: ${pickupDetails}`:''}`:`Doručení na adresu – ${carrier}`;
  const isCodAfterShipping = order?.paymentMethod === 'cod_after_shipping';
  const advanceAmount = Number(order?.shippingPaidInAdvance ?? (shipping + Number(order?.codFee || 0)));
  const codAmount = Number(order?.codAmount ?? Math.max(0, total - advanceAmount));
  const paymentBlock = status === 'zpracovava_se' ? isCodAfterShipping ? `<div style="margin-top:24px;padding:20px;background:#faf8f5;border:1px solid #eee5dc;border-radius:14px"><strong>Dobírka – nyní uhraďte pouze dopravu</strong><div style="font-size:13px;line-height:1.8;margin-top:10px">Číslo účtu (ČR): <strong>5116553005/5500</strong><br>IBAN (zahraniční platby): <strong>CZ92 5500 0000 0051 1655 3005</strong><br>SWIFT/BIC: <strong>RZBCCZPP</strong><br>Variabilní symbol: <strong>${esc(vs)}</strong><br><strong>Částka k úhradě nyní (pouze doprava + dobírkový poplatek):</strong> <strong>${formatMoney(advanceAmount)} Kč</strong><br><strong>Částka, kterou zaplatíte dopravci při převzetí (zboží):</strong> <strong>${formatMoney(codAmount)} Kč</strong><br>Poznámka pro příjemce: <strong>${esc(orderNo)}</strong></div><div style="text-align:center;margin-top:16px"><img src="${paymentQrUrl(order,id,advanceAmount)}" width="220" height="220" alt="QR platba dopravy" style="display:inline-block;border:1px solid #e6ded5;border-radius:8px"></div></div>` : `<div style="margin-top:24px;padding:20px;background:#faf8f5;border:1px solid #eee5dc;border-radius:14px"><strong>Platba bankovním převodem</strong><div style="font-size:13px;line-height:1.8;margin-top:10px">Číslo účtu (ČR): <strong>5116553005/5500</strong><br>IBAN (zahraniční platby): <strong>CZ92 5500 0000 0051 1655 3005</strong><br>SWIFT/BIC: <strong>RZBCCZPP</strong><br>Variabilní symbol: <strong>${esc(vs)}</strong><br>Částka: <strong>${formatMoney(total)} Kč</strong><br>Poznámka pro příjemce: <strong>${esc(orderNo)}</strong></div><div style="text-align:center;margin-top:16px"><img src="${paymentQrUrl(order,id)}" width="220" height="220" alt="QR platba" style="display:inline-block;border:1px solid #e6ded5;border-radius:8px"></div></div>` : '';
  const statusMessage = status === 'nova' ? 'Vaši objednávku evidujeme jako návrh na uzavření smlouvy. O jejím přijetí a dalším postupu Vás budeme informovat.' : status === 'zruseno' ? 'Objednávka byla zrušena.' : 'Prodávající Vaši objednávku výslovně přijal; kupní smlouva je tímto uzavřena.' + (status === 'zpracovava_se' ? ' Níže najdete platební údaje.' : '');
  const withdrawalLink = status !== 'nova' && status !== 'zruseno' && order?.withdrawalToken ? `<p style="margin:20px 0;padding:14px;background:#faf8f5;border:1px solid #e8dfd5;border-radius:10px"><a href="https://www.luvia-decor.cz/api/withdrawal?token=${encodeURIComponent(order.withdrawalToken)}" style="color:#806746;font-weight:700">Odstoupit od smlouvy</a> · Online formulář je dostupný po dobu zákonné lhůty také v zákaznickém účtu.</p>` : '';
  const html=`<div style="font-family:Arial,sans-serif;max-width:650px;margin:auto"><h1>LUVIA DECOR</h1><h2>${esc(label)}</h2><p>Dobrý den, ${esc(order?.customer?.fullName||'zákazníku')},</p><p>${statusMessage} <strong>Objednávka ${esc(orderNo)}.</strong></p><div style="margin:18px 0;padding:14px;background:#faf8f5;border-radius:10px;line-height:1.8;font-size:13px"><strong>Doprava:</strong> ${esc(carrier)}<br><strong>Způsob doručení:</strong> ${esc(deliveryText)}${pickupLabel?`<br><strong>Výdejní místo:</strong> ${esc(pickupLabel)}`:''}${pickupAddress?`<br><strong>Přesná adresa výdejního místa:</strong> ${esc(pickupAddress)}`:''}</div><table style="width:100%;border-collapse:collapse;margin:20px 0"><thead><tr><th style="padding:10px;text-align:left;border-bottom:1px solid #ddd">Produkty</th><th style="padding:10px;text-align:center;border-bottom:1px solid #ddd">Ks</th><th style="padding:10px;text-align:right;border-bottom:1px solid #ddd">Cena</th></tr></thead><tbody>${productsHtml(order)}<tr><td style="padding:10px;border-bottom:1px solid #eee"><strong>Doprava (${esc(carrier)})</strong></td><td style="padding:10px;border-bottom:1px solid #eee;text-align:center">1×</td><td style="padding:10px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap"><strong>${formatMoney(shipping)} Kč</strong></td></tr>${isCodAfterShipping ? `<tr><td style="padding:10px;border-bottom:1px solid #eee"><strong>Poplatek za dobírku</strong></td><td style="padding:10px;border-bottom:1px solid #eee;text-align:center">1×</td><td style="padding:10px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap"><strong>${formatMoney(Number(order.codFee ?? Math.max(0, advanceAmount - shipping)))} Kč</strong></td></tr>` : ''}<tr><td colspan="2" style="padding:14px 10px 10px;text-align:right"><strong>${isCodAfterShipping ? 'Celková hodnota objednávky:' : 'Celkem:'}</strong></td><td style="padding:14px 10px 10px;text-align:right;white-space:nowrap"><strong>${formatMoney(total)} Kč</strong></td></tr>${isCodAfterShipping ? `<tr><td colspan="2" style="padding:8px 10px;text-align:right">Uhradit nyní převodem:</td><td style="padding:8px 10px;text-align:right;white-space:nowrap"><strong>${formatMoney(advanceAmount)} Kč</strong></td></tr><tr><td colspan="2" style="padding:8px 10px;text-align:right">Uhradit dopravci při převzetí:</td><td style="padding:8px 10px;text-align:right;white-space:nowrap"><strong>${formatMoney(codAmount)} Kč</strong></td></tr>` : ''}</tbody></table>${paymentBlock}${withdrawalLink}<p>V případě dotazů nám odpovězte na tento e-mail.</p></div>`;
  const results=await Promise.allSettled([resend.emails.send({from:'Luvia Decor <objednavky@luvia-decor.cz>',to,replyTo:'podpora@luvia-decor.cz',subject:`${label} · ${orderNo} | Luvia Decor`,html}),resend.emails.send({from:'Luvia Decor <objednavky@luvia-decor.cz>',to:seller,subject:`${label} · ${orderNo} | Luvia Decor`,html})]);
  const failed=results.find((r:any)=>r.status==='rejected'||r.value?.error); if(failed){const error=failed.status==='rejected'?failed.reason?.message:failed.value?.error?.message;throw new Error(error||'Resend odmítl e-mail.');}
  return { customer:true, seller:true, sentAt:new Date().toISOString() };
}


const allowed = new Set(['nova','zpracovava_se','zaplaceno','u_prepravce','odeslano','dokonceno','zruseno']);
const ZASLAT_BASE = 'https://www.zaslat.cz/api/v1';

const carrierCode = (carrier: unknown) => {
  const value = String(carrier || '').trim();
  const aliases: Record<string, string> = {
    'Zásilkovna': 'ZASILKOVNA',
    'Balíkovna': 'BALIKOVNA',
    'One By Allegro': 'WEDO',
    'grid.online': 'LIFTAGO',
    'GLS_SK': 'GLS-SK',
  };
  if (aliases[value]) return aliases[value];
  const code = value.toUpperCase();
  return ['PPL','DPD','GLS','TOPTRANS','UPS','GLS-SK','LIFTAGO','FEDEX','WEDO','BALIKOVNA','ZASILKOVNA','SPS'].includes(code) ? code : '';
};

function splitName(fullName: string) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  return { firstname: parts[0] || 'Zákazník', surname: parts.slice(1).join(' ') || 'Luvia Decor' };
}

async function zaslatRequest(path: string, init: RequestInit = {}) {
  const apiKey = String(process.env.ZASLAT_API_KEY || '').trim();
  if (!apiKey) throw new Error('Chybí ZASLAT_API_KEY ve Vercel Environment Variables.');
  const response = await fetch(`${ZASLAT_BASE}${path}`, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Apikey': apiKey, ...(init.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || Number(data?.status) >= 400) {
    const detail = Array.isArray(data?.errors) ? data.errors.map((e: any) => e?.message || e).join('; ') : data?.message;
    throw new Error(detail || `Zaslat API vrátilo HTTP ${response.status}.`);
  }
  return data;
}

async function createZaslatShipment(order: any) {
  if (order?.zaslat?.shipments?.length) return order.zaslat;
  const carrier = carrierCode(order?.delivery?.carrier);
  if (!carrier || order?.delivery?.method === 'personal_pickup' || carrier === 'PENGUINBOX') return { skipped: true, reason: 'Pro tento způsob dopravy se zásilka přes Zaslat nevytváří.' };
  const contactsResponse = await zaslatRequest('/contacts/list', { method: 'GET' });
  const contacts = Object.values(contactsResponse?.data || {}) as any[];
  const senderStreet = 'U Rejdiště 3732/15';
  const senderZip = '767 01';
  const senderCity = 'Kroměříž';
  const sender = contacts.find((contact: any) => String(contact?.street || '').trim().toLowerCase() === senderStreet.toLowerCase() && String(contact?.zip || '').replace(/\s/g, '') === senderZip.replace(/\s/g, '') && String(contact?.city || '').trim().toLowerCase() === senderCity.toLowerCase());
  let senderId = Number(sender?.id || 0);
  if (!senderId) {
    const created = await zaslatRequest('/contacts/add', {
      method: 'POST',
      body: JSON.stringify({ contacts: [{ firstname: 'Ladislav', surname: 'Pekárek', company: 'Luvia Decor', street: senderStreet, city: senderCity, zip: senderZip, country: 'CZ', phone: '+420702345999', email: 'objednavky@luvia-decor.cz', tin: '29905061' }] }),
    });
    senderId = Number(created?.data?.[0] || 0);
  }
  if (!senderId) throw new Error('Zaslat API nevrátilo ID odesílací adresy Luvia Decor.');
  const customer = order.customer || {};
  const { firstname, surname } = splitName(customer.fullName);
  const country = String(customer.country || '').toUpperCase() === 'SLOVENSKO' ? 'SK' : 'CZ';
  const packages = Array.isArray(order?.zaslatPackage) && order.zaslatPackage.length ? order.zaslatPackage : [{ weight: 5, width: 30, height: 20, length: 10 }];
  const shipment: any = {
    carrier,
    type: 'OCCASIONAL',
    pickup_date: new Date().toISOString().slice(0, 10),
    from: { id: senderId },
    to: { firstname, surname, street: String(customer.street || ''), city: String(customer.city || ''), zip: String(customer.zip || ''), country, phone: String(customer.phone || ''), email: String(customer.email || '') },
    packages: packages.map((p: any) => ({ weight: Math.max(0.1, Number(p?.weight) || 1), width: Math.max(1, Number(p?.width) || 30), height: Math.max(1, Number(p?.height) || 20), length: Math.max(1, Number(p?.length) || 10), value: { value: Number(order.paymentMethod === 'cod_after_shipping' ? order.codAmount ?? order.totalPrice ?? 0 : order.totalPrice || 0), currency: 'CZK' }, content: 'Objednávka Luvia Decor' })),
    reference: String(order.orderNumber || order.id || '').slice(0, 255),
    ...(order.paymentMethod === 'cod_after_shipping' && Number(order.codAmount || 0) > 0 ? { services: [{ code: 'cod', data: { bank_currency: 'CZK', bank_account: '5116553005', bank_code: '5500', bank_variable: variableSymbol(order, String(order.id || '')), value: { value: Number(order.codAmount), currency: 'CZK' } } }] } : {}),
  };
  if (order?.delivery?.serviceId) shipment.service_id = Number(order.delivery.serviceId);
  const deliveryBranch = order?.delivery?.zaslatPickupBranch || order?.delivery?.pickupPointCode || order?.delivery?.pickupPointId;
  if (deliveryBranch) shipment.delivery_branch = String(deliveryBranch);
  const response = await zaslatRequest('/shipments/create', { method: 'POST', body: JSON.stringify({ currency: 'CZK', payment_type: 'CREDIT', shipments: [shipment] }) });
  const result = response?.data || {};
  return { createdAt: new Date().toISOString(), order: result.order || null, orderNumber: result.order_number || null, shipments: Array.isArray(result.shipments) ? result.shipments : [], carrier, serviceId: order?.delivery?.serviceId || null, pickupPointCode: deliveryBranch || null };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Metoda není podporovaná.' });
  if (!await requireAdminSession(req, res, { write: true })) return;
  try {
    const action = String(req.query?.action || '').trim();
    const orderId = String(req.body?.orderId || '').trim();
    const status = String(req.body?.status || '').trim();
    await sql`CREATE TABLE IF NOT EXISTS inventory_movements (id BIGSERIAL PRIMARY KEY,product_id TEXT NOT NULL,sku TEXT,product_title TEXT,quantity_delta NUMERIC NOT NULL,quantity_before NUMERIC NOT NULL,quantity_after NUMERIC NOT NULL,reason TEXT NOT NULL,source TEXT NOT NULL DEFAULT 'manual',reference_id TEXT,created_by TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS inventory_movements_reference_unique ON inventory_movements(source,reference_id,product_id) WHERE reference_id IS NOT NULL`;
    if (!orderId) return res.status(400).json({ success: false, error: 'Chybí ID objednávky.' });
    await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    const rows = await sql`SELECT data FROM orders WHERE id = ${orderId} LIMIT 1`;
    if (!rows.length) return res.status(404).json({ success: false, error: 'Objednávka nenalezena.' });
    // Neon normally decodes JSONB automatically, but tolerate deployments/drivers returning it as text.
    const storedData = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
    if (!storedData || typeof storedData !== 'object' || Array.isArray(storedData)) {
      throw new Error('Data objednávky mají neočekávaný formát.');
    }
    if (action === 'tracking') {
      if (!rows.length) return res.status(404).json({ success: false, error: 'Objednávka nenalezena.' });
      const storedData = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
      if (!storedData || typeof storedData !== 'object' || Array.isArray(storedData)) throw new Error('Data objednávky mají neočekávaný formát.');
      if (req.body?.remove === true) {
        const updated = { ...(storedData as Record<string, unknown>), updatedAt: new Date().toISOString() } as Record<string, unknown>;
        delete updated.tracking;
        const saved = await sql`UPDATE orders SET data = ${JSON.stringify(updated)}::jsonb WHERE id = ${orderId} RETURNING data`;
        const data = typeof saved[0]?.data === 'string' ? JSON.parse(saved[0].data) : saved[0]?.data;
        return res.status(200).json({ ...(data || updated), id: orderId });
      }
      const trackingNumber = String(req.body?.trackingNumber || '').trim();
      const carrier = String(req.body?.carrier || '').trim();
      if (!trackingNumber) return res.status(400).json({ success: false, error: 'Zadejte číslo zásilky.' });
      if (!['PPL', 'DPD', 'Zásilkovna'].includes(carrier)) return res.status(400).json({ success: false, error: 'Vyberte podporovaného přepravce.' });
      const trackingUrl = carrier === 'PPL'
        ? `https://www.ppl.cz/vyhledat-zasilku?shipmentId=${encodeURIComponent(trackingNumber)}`
        : carrier === 'DPD'
          ? `https://www.dpd.com/cz/cs/receiving/track/?parcelNumber=${encodeURIComponent(trackingNumber)}`
          : `https://tracking.packeta.com/cs/?id=${encodeURIComponent(trackingNumber)}`;
      const currentTracking = (storedData as any).tracking || {};
      const tracking = { ...currentTracking, carrier, trackingNumber, status: String(req.body?.status || currentTracking.status || 'Zásilka evidována'), trackingUrl, updatedAt: new Date().toISOString(), ...(req.body?.refresh ? { lastCheckedAt: new Date().toISOString() } : {}) };
      const updated = { ...(storedData as Record<string, unknown>), tracking, updatedAt: new Date().toISOString() };
      const saved = await sql`UPDATE orders SET data = ${JSON.stringify(updated)}::jsonb WHERE id = ${orderId} RETURNING data`;
      const data = typeof saved[0]?.data === 'string' ? JSON.parse(saved[0].data) : saved[0]?.data;
      return res.status(200).json({ ...(data || updated), id: orderId });
    }
    if (!allowed.has(status)) return res.status(400).json({ success: false, error: 'Neplatný stav objednávky.' });
    if (action === 'email') {
      const result = await sendOrderStatusEmails(storedData, orderId, status);
      return res.status(200).json({ success: true, ...result });
    }
    let order: any = { ...(storedData as Record<string, unknown>), status, updatedAt: new Date().toISOString() };
    if (status === 'zruseno' && !order.stockRestoredAt) {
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
            'Vrácení zásoby po zrušení objednávky','order_cancel_restore',${orderId}
          FROM deducted d JOIN products p ON p.id=d.product_id
          ON CONFLICT DO NOTHING RETURNING product_id,quantity_delta
        ), updated AS (
          UPDATE products p SET
            data=jsonb_set(jsonb_set(p.data,'{stockQuantity}',to_jsonb(COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0)+c.quantity_delta),true),'{inStock}',to_jsonb(COALESCE(NULLIF(p.data->>'stockQuantity','')::numeric,0)+c.quantity_delta>0),true),
            updated_at=NOW()
          FROM claimed c WHERE p.id=c.product_id RETURNING p.id
        ) SELECT COUNT(*) AS restored FROM updated
      `;
      order.stockRestoredAt = new Date().toISOString();
    }
    if (status === 'zruseno' && !order.couponRestoredAt && order.couponCode) {
      const couponRows = await sql`SELECT id, note FROM coupons WHERE UPPER(TRIM(code)) = UPPER(TRIM(${String(order.couponCode)})) LIMIT 1`;
      if (couponRows.length) {
        const coupon = couponRows[0];
        if (coupon.note === 'gift-voucher' && Number(order.giftVoucherUsed || 0) > 0) {
          await sql`UPDATE coupons SET remaining_value = COALESCE(remaining_value, value) + ${Number(order.giftVoucherUsed)}, active = TRUE WHERE id = ${coupon.id}`;
        } else {
          await sql`UPDATE coupons SET uses_count = GREATEST(0, uses_count - 1), active = CASE WHEN (expires_at IS NULL OR expires_at > NOW()) AND (max_uses IS NULL OR uses_count - 1 < max_uses) THEN TRUE ELSE active END WHERE id = ${coupon.id}`;
        }
      }
      order.couponRestoredAt = new Date().toISOString();
    }
    if (status === 'u_prepravce' && !order.zaslat?.shipments?.length && process.env.ZASLAT_API_KEY) {
      try { order.zaslat = await createZaslatShipment(order); }
      catch (zaslatError: any) { order.zaslat = { createdAt: new Date().toISOString(), error: zaslatError?.message || 'Vytvoření zásilky přes Zaslat selhalo.' }; console.error('Zaslat shipment creation error:', zaslatError); }
    }
    // Update JSONB fields directly in Postgres to avoid driver/serialization edge cases.

    const updatedRows = await sql`UPDATE orders SET data = ${JSON.stringify(order)}::jsonb WHERE id = ${orderId} RETURNING data`;

    if (status === 'zaplaceno') {
      // Marking an order as paid automatically records its received payment once.
      // Cash-on-delivery orders record only the advance shipping payment here.
      await sql`CREATE TABLE IF NOT EXISTS cashbook_entries (id TEXT PRIMARY KEY,direction TEXT NOT NULL CHECK(direction IN ('income','expense')),amount NUMERIC NOT NULL CHECK(amount>0),payment_method TEXT NOT NULL,description TEXT NOT NULL,reference TEXT,created_by TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      const paidAmount = Number(order.paymentMethod === 'cod_after_shipping'
        ? order.shippingPaidInAdvance ?? (Number(order.shipping || 0) + Number(order.codFee || 0))
        : order.totalPrice || 0);
      if (Number.isFinite(paidAmount) && paidAmount > 0) {
        const paymentId = `cash-order-${orderId}`;
        await sql`INSERT INTO cashbook_entries(id,direction,amount,payment_method,description,reference,created_by)
          VALUES(${paymentId},'income',${Math.round(paidAmount*100)/100},'bank_transfer',${'Uhrazená objednávka '+String(order.orderNumber||orderId)},${String(order.orderNumber||orderId)},'system')
          ON CONFLICT(id) DO NOTHING`;
      }
    }
    if (!updatedRows.length) return res.status(404).json({ success: false, error: 'Objednávka při ukládání zmizela z databáze.' });
    const savedData = typeof updatedRows[0].data === 'string' ? JSON.parse(updatedRows[0].data) : updatedRows[0].data;
    return res.status(200).json({ success: true, order: { ...savedData, id: orderId } });
  } catch (error: any) {
    console.error('Order status API error:', { message: error?.message, stack: error?.stack });
    return res.status(500).json({ success: false, error: error?.message || 'Chyba serveru.' });
  }
}
