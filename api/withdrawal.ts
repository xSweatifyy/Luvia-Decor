import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL || '');
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] || c));
const page = (title: string, body: string, status = 200) => (res: VercelResponse) => res.status(status).setHeader('Content-Type','text/html; charset=utf-8').end(`<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Luvia Decor</title><style>body{margin:0;padding:24px;background:#faf8f5;color:#302923;font-family:Arial,sans-serif}.card{max-width:650px;margin:6vh auto;background:white;border:1px solid #e8dfd5;border-radius:24px;padding:28px;box-shadow:0 12px 40px #30292312}h1{font-size:26px;margin:0 0 14px}p{line-height:1.65;color:#6b5e53}.field{display:block;margin:14px 0;font-size:13px;font-weight:700}.field input{display:block;box-sizing:border-box;width:100%;margin-top:7px;padding:13px;border:1px solid #ded3c7;border-radius:12px;font-size:15px}.btn{border:0;border-radius:12px;background:#302923;color:white;padding:14px 18px;font-weight:700;cursor:pointer}.muted{font-size:12px;color:#85786e}</style></head><body><main class="card"><p style="letter-spacing:2px;text-transform:uppercase;font-size:11px;color:#9a7b58;font-weight:700">Luvia Decor</p><h1>${esc(title)}</h1>${body}</main></body></html>');

async function sendConfirmation(to: string, orderNumber: string, withdrawal: any) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY není nastaven.');
  const html = `<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#302923"><h1>Luvia Decor</h1><h2>Potvrzení přijetí odstoupení od smlouvy</h2><p>Dobrý den, ${esc(withdrawal.fullName)},</p><p>Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ${esc(orderNumber)}.</p><p><strong>Obsah prohlášení:</strong> ${esc(withdrawal.statement)}</p><p><strong>Jméno:</strong> ${esc(withdrawal.fullName)}<br><strong>E-mail pro potvrzení:</strong> ${esc(to)}<br><strong>Datum a čas odeslání:</strong> ${esc(withdrawal.submittedAt)}</p><p>Vaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.</p></div>`;
  const text = `Potvrzujeme přijetí Vašeho prohlášení o odstoupení od smlouvy ${orderNumber}.\n\nObsah prohlášení: ${withdrawal.statement}\nJméno: ${withdrawal.fullName}\nE-mail: ${to}\nDatum a čas odeslání: ${withdrawal.submittedAt}\n\nVaše prohlášení jsme zaznamenali. O dalším postupu vypořádání Vás budeme informovat.`; const response = await fetch('https://api.resend.com/emails', { method:'POST', headers:{ Authorization:`Bearer ${key}`, 'Content-Type':'application/json' }, body:JSON.stringify({ from:'Luvia Decor <objednavky@luvia-decor.cz>', to:[to], reply_to:'podpora@luvia-decor.cz', subject:`Potvrzení odstoupení od smlouvy · ${orderNumber} | Luvia Decor`, html, text }) });
  if (!response.ok) throw new Error('Potvrzovací e-mail se nepodařilo odeslat.');
  const seller = String(process.env.ORDER_NOTIFY_EMAIL || 'objednavky@luvia-decor.cz').trim();
  if (seller && seller.toLowerCase() !== to.toLowerCase()) {
    await fetch('https://api.resend.com/emails', { method:'POST', headers:{ Authorization:`Bearer ${key}`, 'Content-Type':'application/json' }, body:JSON.stringify({ from:'Luvia Decor <objednavky@luvia-decor.cz>', to:[seller], subject:`NOVÉ ODSTOUPENÍ · ${orderNumber}`, html }) });
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    await sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    const payload: any = typeof req.body === 'string' ? Object.fromEntries(new URLSearchParams(req.body)) : (req.body || {});
    const token = String(req.method === 'GET' ? req.query.token || '' : payload.token || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(token)) return page('Odkaz není platný','<p>Odkaz pro odstoupení od smlouvy není platný. Kontaktujte nás na podpora@luvia-decor.cz.</p>',404)(res);
    const rows = await sql`SELECT id,data FROM orders WHERE data->>'withdrawalToken'=${token} LIMIT 1`;
    if (!rows.length) return page('Objednávka nebyla nalezena','<p>Odkaz je neplatný nebo již není dostupný. Kontaktujte podporu Luvia Decor.</p>',404)(res);
    const order = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
    const orderNumber = String(order.orderNumber || rows[0].id);
    if (req.method === 'GET') {
      if (order.withdrawal?.submittedAt) return page('Odstoupení již bylo odesláno',`<p>Pro objednávku <strong>${esc(orderNumber)}</strong> jsme již přijali prohlášení o odstoupení.</p><p class="muted">Datum a čas: ${esc(order.withdrawal.submittedAt)}</p><p>Pokud Vám nepřišlo potvrzení e-mailem, můžete si jej nechat znovu odeslat.</p><form action="/api/withdrawal" method="POST"><input type="hidden" name="token" value="${esc(token)}"><input type="hidden" name="fullName" value="${esc(order.withdrawal.fullName || order.customer?.fullName || '')}"><input type="hidden" name="orderNumber" value="${esc(orderNumber)}"><input type="hidden" name="email" value="${esc(order.customer?.email || '')}"><button class="btn" type="submit">Znovu odeslat potvrzení</button></form>`)(res);
      const body = `<p>Pomocí tohoto formuláře můžete odeslat prohlášení o odstoupení od smlouvy. Zákonná oprávněnost odstoupení se posuzuje podle povahy smlouvy a příslušných právních předpisů.</p><p><strong>Objednávka:</strong> ${esc(orderNumber)}</p><button class="btn" type="button" onclick="document.getElementById('withdrawal').hidden=false;this.hidden=true">Odstoupit od smlouvy</button><form id="withdrawal" action="/api/withdrawal" method="POST" hidden><input type="hidden" name="token" value="${esc(token)}"><label class="field">Jméno a příjmení<input name="fullName" required autocomplete="name" value="${esc(order.customer?.fullName || '')}"></label><label class="field">Číslo smlouvy / objednávky<input name="orderNumber" required readonly value="${esc(orderNumber)}"></label><label class="field">E-mail pro potvrzení přijetí<input name="email" type="email" required autocomplete="email" value="${esc(order.customer?.email || '')}"></label><label class="field">Upřesnění odstoupení (nepovinné)<textarea name="details" rows="3" style="display:block;box-sizing:border-box;width:100%;margin-top:7px;padding:13px;border:1px solid #ded3c7;border-radius:12px;font:inherit" placeholder="Např. odstupuji pouze od těchto položek…"></textarea></label><p class="muted">Odesláním potvrzujete, že uvedené údaje jsou správné a že chcete učinit prohlášení o odstoupení od uvedené smlouvy.</p><button class="btn" type="submit">Potvrdit odstoupení od smlouvy</button></form>`;
      return page('Online odstoupení od smlouvy',body)(res);
    }
    if (req.method !== 'POST') return res.status(405).json({error:'Metoda není podporovaná.'});
    const fullName=String(payload.fullName||'').trim();
    const email=String(payload.email||'').trim().toLowerCase();
    const submittedOrder=String(payload.orderNumber||'').trim(); const details=String(payload.details||'').trim();
    if (!fullName || !/^\S+@\S+\.\S+$/.test(email) || submittedOrder !== orderNumber) return page('Údaje nejsou správné','<p>Vyplňte jméno, platný e-mail a správné číslo objednávky. Vraťte se na formulář a údaje opravte.</p>',400)(res);
    if (email !== String(order.customer?.email||'').trim().toLowerCase()) return page('E-mail nesouhlasí','<p>Zadaný e-mail se neshoduje s e-mailem objednávky. Vraťte se na formulář nebo kontaktujte podporu.</p>',403)(res);
    const withdrawal = order.withdrawal?.submittedAt ? order.withdrawal : { fullName, email, orderNumber, details, statement:`Odstupuji od smlouvy identifikované objednávkou ${orderNumber}.${details ? ` Upřesnění: ${details}` : ''}`, submittedAt:new Date().toISOString() };
    if (!order.withdrawal?.submittedAt) {
      const saved = await sql`UPDATE orders SET data=jsonb_set(data,'{withdrawal}',${JSON.stringify(withdrawal)}::jsonb,TRUE) WHERE id=${rows[0].id} AND COALESCE(data->'withdrawal'->>'submittedAt','')='' RETURNING id`;
      if (!saved.length) return page('Odstoupení již bylo odesláno','<p>Prohlášení o odstoupení již bylo přijato. Obnovte stránku a zkontrolujte potvrzovací e-mail.</p>',409)(res);
    }
    await sendConfirmation(email,orderNumber,withdrawal);
    return page('Odstoupení bylo přijato',`<p>Vaše prohlášení o odstoupení od smlouvy k objednávce <strong>${esc(orderNumber)}</strong> jsme přijali.</p><p>Potvrzení s obsahem prohlášení a datem a časem odeslání jsme zaslali na uvedený e-mail.</p><p>O dalším postupu Vás budeme informovat.</p>`)(res);
  } catch (error:any) {
    console.error('[withdrawal-api]',error);
    return page('Odstoupení se nepodařilo odeslat',`<p>${esc(error?.message||'Zkuste to znovu nebo kontaktujte podporu Luvia Decor.')}</p>`,500)(res);
  }
}
