import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
const sql = neon(process.env.DATABASE_URL || '');
const canRead=(u:any)=>Boolean(u&&['admin','editor','read_only'].includes(String(u.role))&&String(u.email||'').trim());
const canEdit=(u:any)=>Boolean(u&&['admin','editor'].includes(String(u.role))&&String(u.email||'').trim());
function queryAdmin(req:VercelRequest){try{const raw=typeof req.query.adminUser==='string'?req.query.adminUser:'';return raw?JSON.parse(raw):null;}catch{return null;}}
const money=(n:any)=>Math.round((Number(n)||0)*100)/100;
async function ensureTables(){
 await sql`CREATE TABLE IF NOT EXISTS cashbook_entries (id TEXT PRIMARY KEY,direction TEXT NOT NULL CHECK(direction IN ('income','expense')),amount NUMERIC NOT NULL CHECK(amount>0),payment_method TEXT NOT NULL,description TEXT NOT NULL,reference TEXT,created_by TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
 await sql`CREATE INDEX IF NOT EXISTS cashbook_entries_created_idx ON cashbook_entries(created_at DESC)`;
 await sql`CREATE TABLE IF NOT EXISTS cashbook_settings (id INTEGER PRIMARY KEY DEFAULT 1 CHECK(id=1),opening_balance NUMERIC NOT NULL DEFAULT 0,updated_by TEXT,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
 await sql`INSERT INTO cashbook_settings(id,opening_balance) VALUES(1,0) ON CONFLICT(id) DO NOTHING`;
 await sql`CREATE TABLE IF NOT EXISTS cashbook_closures (id TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),created_by TEXT NOT NULL,data JSONB NOT NULL)`;
}
const entryShape=(r:any)=>({id:r.id,direction:r.direction,amount:Number(r.amount),paymentMethod:r.payment_method,description:r.description,reference:r.reference||'',createdBy:r.created_by,createdAt:r.created_at});
export default async function handler(req:VercelRequest,res:VercelResponse){
 res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
 if(req.method==='OPTIONS')return res.status(204).end();
 try{
  await ensureTables();const action=String(req.query.action||'report');
  if(req.method==='GET'){
   const user=queryAdmin(req);if(!canRead(user))return res.status(403).json({error:'Přehled pokladny vyžaduje přihlášení do administrace.'});
   if(action==='report'){
    const [entries24,allTotals,setting,closures]=await Promise.all([
     sql`SELECT * FROM cashbook_entries WHERE created_at >= NOW()-INTERVAL '24 hours' ORDER BY created_at DESC LIMIT 500`,
     sql`SELECT direction,payment_method,COALESCE(SUM(amount),0) AS total FROM cashbook_entries GROUP BY direction,payment_method`,
     sql`SELECT opening_balance FROM cashbook_settings WHERE id=1`,
     sql`SELECT id,created_at,created_by,data FROM cashbook_closures ORDER BY created_at DESC LIMIT 30`
    ]);
    const entries=entries24.map(entryShape);const summary:any={income:0,expense:0,cashIncome:0,cashExpense:0,cardIncome:0,cardExpense:0,bankIncome:0,bankExpense:0,otherIncome:0,otherExpense:0,count:entries.length};
    for(const e of entries){summary[e.direction]+=e.amount;const key=e.paymentMethod==='cash'?'cash':e.paymentMethod==='card'?'card':e.paymentMethod==='bank_transfer'?'bank':'other';summary[key+(e.direction==='income'?'Income':'Expense')]+=e.amount;}
    const openingBalance=Number(setting[0]?.opening_balance||0);
    const allCashIncome=Number(allTotals.find((r:any)=>r.direction==='income'&&r.payment_method==='cash')?.total||0);
    const allCashExpense=Number(allTotals.find((r:any)=>r.direction==='expense'&&r.payment_method==='cash')?.total||0);
    const cashBalance=money(openingBalance+allCashIncome-allCashExpense);
    return res.status(200).json({entries,summary:Object.fromEntries(Object.entries(summary).map(([k,v])=>[k,typeof v==='number'?money(v):v])),openingBalance,cashBalance,closures:closures.map((r:any)=>({id:r.id,createdAt:r.created_at,createdBy:r.created_by,...(r.data||{})}))});
   }
   if(action==='closures'){const rows=await sql`SELECT id,created_at,created_by,data FROM cashbook_closures ORDER BY created_at DESC LIMIT 50`;return res.status(200).json(rows.map((r:any)=>({id:r.id,createdAt:r.created_at,createdBy:r.created_by,...(r.data||{})})));}
   return res.status(400).json({error:'Neznámá akce.'});
  }
  if(req.method!=='POST')return res.status(405).json({error:'Nepodporovaná metoda.'});
  const body=req.body||{};if(!canEdit(body.adminUser))return res.status(403).json({error:'Tato operace vyžaduje oprávnění administrátora.'});
  const actor=String(body.adminUser.email).trim().toLowerCase();
  if(action==='entry'){
   const direction=String(body.direction||''),paymentMethod=String(body.paymentMethod||'cash'),amount=money(body.amount),description=String(body.description||'').trim().slice(0,500),reference=String(body.reference||'').trim().slice(0,160);
   if(!['income','expense'].includes(direction)||!['cash','card','bank_transfer','other'].includes(paymentMethod)||amount<=0||!description)return res.status(400).json({error:'Vyplňte typ pohybu, kladnou částku, způsob platby a popis.'});
   const id='cash-'+Date.now()+'-'+Math.random().toString(36).slice(2,8);
   const rows=await sql`INSERT INTO cashbook_entries(id,direction,amount,payment_method,description,reference,created_by) VALUES(${id},${direction},${amount},${paymentMethod},${description},${reference||null},${actor}) RETURNING *`;
   return res.status(201).json({success:true,entry:entryShape(rows[0])});
  }
  if(action==='settings'){
   const opening=Number(body.openingBalance);if(!Number.isFinite(opening)||opening<0||opening>1000000000)return res.status(400).json({error:'Počáteční hotovost musí být nezáporná částka.'});
   await sql`UPDATE cashbook_settings SET opening_balance=${money(opening)},updated_by=${actor},updated_at=NOW() WHERE id=1`;
   return res.status(200).json({success:true,openingBalance:money(opening)});
  }
  if(action==='close'){
   const [entries,setting,allTotals]=await Promise.all([
    sql`SELECT * FROM cashbook_entries WHERE created_at >= NOW()-INTERVAL '24 hours' ORDER BY created_at ASC`,
    sql`SELECT opening_balance FROM cashbook_settings WHERE id=1`,
    sql`SELECT direction,payment_method,COALESCE(SUM(amount),0) AS total FROM cashbook_entries GROUP BY direction,payment_method`
   ]);
   const list=entries.map(entryShape);const total=(direction:string,method?:string)=>money(list.filter((e:any)=>e.direction===direction&&(!method||e.paymentMethod===method)).reduce((s:number,e:any)=>s+e.amount,0));
   const openingBalance=Number(setting[0]?.opening_balance||0);
   const allCashIncome=Number(allTotals.find((r:any)=>r.direction==='income'&&r.payment_method==='cash')?.total||0);
   const allCashExpense=Number(allTotals.find((r:any)=>r.direction==='expense'&&r.payment_method==='cash')?.total||0);
   const cashBalance=money(openingBalance+allCashIncome-allCashExpense);
   const snapshot={period:'Posledních 24 hodin',from:new Date(Date.now()-86400000).toISOString(),to:new Date().toISOString(),openingBalance,cashBalance,income:total('income'),expense:total('expense'),cashIncome:total('income','cash'),cashExpense:total('expense','cash'),cardIncome:total('income','card'),bankIncome:total('income','bank_transfer'),otherIncome:total('income','other'),entries:list};
   const id='cash-close-'+Date.now()+'-'+Math.random().toString(36).slice(2,7);
   await sql`INSERT INTO cashbook_closures(id,created_by,data) VALUES(${id},${actor},${JSON.stringify(snapshot)}::jsonb)`;
   return res.status(201).json({success:true,id,createdAt:snapshot.to,createdBy:actor,...snapshot});
  }
  return res.status(400).json({error:'Neznámá akce.'});
 }catch(error:any){console.error('Cashbook API error:',error);return res.status(500).json({error:error?.message||'Pokladnu se nepodařilo načíst.'});}
}
