import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL || '');
const allowed = (user:any) => Boolean(user && ['admin','editor'].includes(String(user.role)) && String(user.email || '').trim());
const canRead = (user:any) => Boolean(user && ['admin','editor','read_only'].includes(String(user.role)) && String(user.email || '').trim());
function queryAdmin(req:VercelRequest) { try { const raw=typeof req.query.adminUser==='string'?req.query.adminUser:''; return raw?JSON.parse(raw):null; } catch { return null; } }
const cors = (res:VercelResponse) => {
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
};
async function ensureTables() {
  await sql`CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`CREATE TABLE IF NOT EXISTS inventory_movements (id BIGSERIAL PRIMARY KEY,product_id TEXT NOT NULL,sku TEXT,product_title TEXT,quantity_delta NUMERIC NOT NULL,quantity_before NUMERIC NOT NULL,quantity_after NUMERIC NOT NULL,reason TEXT NOT NULL,source TEXT NOT NULL DEFAULT 'manual',reference_id TEXT,created_by TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`CREATE TABLE IF NOT EXISTS inventory_closures (id TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),created_by TEXT NOT NULL,data JSONB NOT NULL)`;
  await sql`CREATE TABLE IF NOT EXISTS inventory_sessions (id TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),created_by TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',data JSONB NOT NULL)`;
  await sql`CREATE TABLE IF NOT EXISTS inventory_alerts (id TEXT PRIMARY KEY,order_id TEXT NOT NULL,product_id TEXT NOT NULL,sku TEXT,title TEXT NOT NULL,available NUMERIC NOT NULL,requested NUMERIC NOT NULL,projected NUMERIC NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),acknowledged_at TIMESTAMPTZ,acknowledged_by TEXT)`;
}
const numberOrNull=(value:any):number|null => value===null||value===undefined||value===''||!Number.isFinite(Number(value))?null:Number(value);
const money=(value:number|null) => value===null?null:Math.round(value*100)/100;
function summarize(products:any[]) {
  const tracked=products.filter(p=>p.stockQuantity!==undefined&&p.stockQuantity!==null&&Number.isFinite(Number(p.stockQuantity)));
  const totalQuantity=tracked.reduce((sum,p)=>sum+Number(p.stockQuantity),0);
  let purchaseValue=0, purchaseValued=0, missingPurchasePrice=0, saleValue=0, saleValued=0;
  for(const p of tracked) {
    const qty=Number(p.stockQuantity);
    const purchase=numberOrNull(p.purchasePrice ?? p.costPrice ?? p.buyPrice);
    const sale=numberOrNull(p.price);
    if(purchase!==null){purchaseValue+=purchase*qty;purchaseValued++}else missingPurchasePrice++;
    if(sale!==null){saleValue+=sale*qty;saleValued++}
  }
  return {productCount:products.length,trackedCount:tracked.length,untrackedCount:products.length-tracked.length,totalQuantity,negativeCount:tracked.filter(p=>Number(p.stockQuantity)<0).length,zeroCount:tracked.filter(p=>Number(p.stockQuantity)===0).length,lowCount:tracked.filter(p=>Number(p.stockQuantity)>0&&Number(p.stockQuantity)<=5).length,purchaseValue:money(purchaseValue),purchaseValuedCount:purchaseValued,missingPurchasePrice,saleValue:money(saleValue),saleValuedCount:saleValued};
}
export default async function handler(req:VercelRequest,res:VercelResponse) {
  cors(res);
  if(req.method==='OPTIONS') return res.status(204).end();
  try {
    await ensureTables();
    const action=String(req.query.action||'');
    if(req.method==='GET' && ['closures','sessions','alerts','report'].includes(action) && !canRead(queryAdmin(req))) return res.status(403).json({error:'Přístup ke skladovým protokolům vyžaduje přihlášení.'});
    if(req.method==='GET' && action==='closures') {
      const rows=await sql`SELECT id,created_at,created_by,data FROM inventory_closures ORDER BY created_at DESC LIMIT 50`;
      return res.status(200).json(rows.map((r:any)=>({id:r.id,createdAt:r.created_at,createdBy:r.created_by,summary:r.data?.summary||{},title:r.data?.title||'Uzávěrka skladu'})));
    }
    if(req.method==='GET' && action==='sessions') {
      const rows=await sql`SELECT id,created_at,updated_at,created_by,status,data FROM inventory_sessions ORDER BY created_at DESC LIMIT 30`;
      return res.status(200).json(rows.map((r:any)=>({id:r.id,createdAt:r.created_at,updatedAt:r.updated_at,createdBy:r.created_by,status:r.status,title:r.data?.title||'Inventura',items:r.data?.items||[]})));
    }
    if(req.method==='GET' && action==='alerts') {
      const rows=await sql`SELECT id,order_id,product_id,sku,title,available,requested,projected,created_at,acknowledged_at,acknowledged_by FROM inventory_alerts ORDER BY created_at DESC LIMIT 100`;
      return res.status(200).json(rows);
    }
    if(req.method==='GET' && action==='report') {
      const rows=await sql`SELECT data FROM products ORDER BY LOWER(COALESCE(data->>'title',data->>'name',''))`;
      const products=(rows as any[]).map(r=>r.data||{});
      return res.status(200).json({products,summary:summarize(products)});
    }
    const body=req.body||{};
    if(!allowed(body.adminUser)) return res.status(403).json({error:'Tato operace vyžaduje oprávnění administrace.'});
    const actor=String(body.adminUser.email).trim().toLowerCase();
    if(req.method==='POST' && action==='acknowledge') {
      const alertId=String(body.alertId||'');
      if(!alertId) return res.status(400).json({error:'Chybí ID upozornění.'});
      const rows=await sql`UPDATE inventory_alerts SET acknowledged_at=NOW(),acknowledged_by=${actor} WHERE id=${alertId} AND acknowledged_at IS NULL RETURNING id`;
      return res.status(200).json({success:true,acknowledged:rows.length>0});
    }
    if(req.method==='POST' && action==='close') {
      const rows=await sql`SELECT data FROM products ORDER BY LOWER(COALESCE(data->>'title',data->>'name',''))`;
      const products=(rows as any[]).map(r=>r.data||{});
      const summary=summarize(products);
      const id='close-'+Date.now()+'-'+Math.random().toString(36).slice(2,7);
      const snapshot={title:String(body.title||'Uzávěrka skladu').slice(0,120),closedAt:new Date().toISOString(),summary,products:products.map(p=>({id:p.id,sku:p.sku||'',title:p.title||p.name||'',stockQuantity:numberOrNull(p.stockQuantity),purchasePrice:numberOrNull(p.purchasePrice??p.costPrice??p.buyPrice),salePrice:numberOrNull(p.price),purchaseValue:numberOrNull(p.purchasePrice??p.costPrice??p.buyPrice)===null?null:money(Number(p.purchasePrice??p.costPrice??p.buyPrice)*Number(p.stockQuantity||0)),saleValue:numberOrNull(p.price)===null?null:money(Number(p.price)*Number(p.stockQuantity||0))}))};
      await sql`INSERT INTO inventory_closures(id,created_by,data) VALUES(${id},${actor},${JSON.stringify(snapshot)}::jsonb)`;
      return res.status(201).json({success:true,id,createdAt:snapshot.closedAt,createdBy:actor,summary,products:snapshot.products});
    }
    if(req.method==='POST' && action==='start') {
      const rows=await sql`SELECT data FROM products ORDER BY LOWER(COALESCE(data->>'title',data->>'name',''))`;
      const products=(rows as any[]).map(r=>r.data||{});
      const id='inv-'+Date.now()+'-'+Math.random().toString(36).slice(2,7);
      const session={title:String(body.title||'Inventura skladu').slice(0,120),startedAt:new Date().toISOString(),items:products.map(p=>({productId:String(p.id),sku:String(p.sku||''),title:String(p.title||p.name||''),systemQuantity:numberOrNull(p.stockQuantity),actualQuantity:null,purchasePrice:numberOrNull(p.purchasePrice??p.costPrice??p.buyPrice),salePrice:numberOrNull(p.price)}))};
      await sql`INSERT INTO inventory_sessions(id,created_by,status,data) VALUES(${id},${actor},'open',${JSON.stringify(session)}::jsonb)`;
      return res.status(201).json({success:true,id,status:'open',...session});
    }
    if(req.method==='PUT' && action==='count') {
      const sessionId=String(body.sessionId||''); const productId=String(body.productId||'');
      const actual=Number(body.actualQuantity);
      if(!sessionId||!productId||!Number.isInteger(actual)||actual<0) return res.status(400).json({error:'Zadejte platný počet skutečně napočítaných kusů.'});
      const rows=await sql`SELECT data,status FROM inventory_sessions WHERE id=${sessionId} LIMIT 1`;
      if(!rows.length) return res.status(404).json({error:'Inventura nebyla nalezena.'});
      if(rows[0].status!=='open') return res.status(409).json({error:'Tato inventura již není otevřená.'});
      const data=rows[0].data||{}; const items=Array.isArray(data.items)?data.items:[];
      const index=items.findIndex((item:any)=>item.productId===productId);
      if(index<0) return res.status(404).json({error:'Produkt v této inventuře nebyl nalezen.'});
      items[index]={...items[index],actualQuantity:actual,countedAt:new Date().toISOString(),countedBy:actor};
      const next={...data,items};
      await sql`UPDATE inventory_sessions SET data=${JSON.stringify(next)}::jsonb,updated_at=NOW() WHERE id=${sessionId} AND status='open'`;
      return res.status(200).json({success:true,item:items[index]});
    }
    if(req.method==='POST' && action==='finalize') {
      const sessionId=String(body.sessionId||'');
      if(!sessionId) return res.status(400).json({error:'Chybí ID inventury.'});
      const claimed=await sql`UPDATE inventory_sessions SET status='processing',updated_at=NOW() WHERE id=${sessionId} AND status='open' RETURNING data`;
      if(!claimed.length) return res.status(409).json({error:'Inventura neexistuje, již byla uzavřena nebo ji právě zpracovává jiný uživatel.'});
      const session=claimed[0].data||{}; const items=Array.isArray(session.items)?session.items:[];
      const missing=items.filter((item:any)=>item.actualQuantity===null||item.actualQuantity===undefined||!Number.isInteger(Number(item.actualQuantity))||Number(item.actualQuantity)<0);
      if(missing.length) {
        await sql`UPDATE inventory_sessions SET status='open' WHERE id=${sessionId} AND status='processing'`;
        return res.status(400).json({error:`Není spočítáno všech ${missing.length} položek. Inventuru nelze uzavřít.`,missing:missing.length});
      }
      try {
        const statements=items.map((item:any)=>sql`
          WITH target AS (
            SELECT id,data,COALESCE(NULLIF(data->>'stockQuantity','')::numeric,0) AS current_stock
            FROM products WHERE id=${item.productId} FOR UPDATE
          ), updated AS (
            UPDATE products p SET data=jsonb_set(jsonb_set(p.data,'{stockQuantity}',to_jsonb(target.current_stock+(${Number(item.actualQuantity)}-${Number(item.systemQuantity??0)})),true),'{inStock}',to_jsonb(target.current_stock+(${Number(item.actualQuantity)}-${Number(item.systemQuantity??0)})>0),true),updated_at=NOW()
            FROM target WHERE p.id=target.id RETURNING p.id,p.data,target.current_stock
          ), logged AS (
            INSERT INTO inventory_movements(product_id,sku,product_title,quantity_delta,quantity_before,quantity_after,reason,source,reference_id,created_by)
            SELECT id,data->>'sku',COALESCE(data->>'title',data->>'name'),${Number(item.actualQuantity)}-${Number(item.systemQuantity??0)},current_stock,current_stock+(${Number(item.actualQuantity)}-${Number(item.systemQuantity??0)}),'Inventurní rozdíl','inventory',${sessionId},${actor}
            FROM updated WHERE ${Number(item.actualQuantity)}<>${Number(item.systemQuantity??0)} RETURNING id
          ) SELECT COUNT(*) AS changed FROM updated
        `);
        await sql.transaction(statements);
        const completed={...session,completedAt:new Date().toISOString(),completedBy:actor,summary:{counted:items.length,differences:items.filter((item:any)=>Number(item.systemQuantity??0)!==Number(item.actualQuantity)).length}};
        await sql`UPDATE inventory_sessions SET status='completed',data=${JSON.stringify(completed)}::jsonb,updated_at=NOW() WHERE id=${sessionId} AND status='processing'`;
        return res.status(200).json({success:true,id:sessionId,status:'completed',summary:completed.summary,items});
      } catch(error) {
        await sql`UPDATE inventory_sessions SET status='open',updated_at=NOW() WHERE id=${sessionId} AND status='processing'`;
        throw error;
      }
    }
    return res.status(405).json({error:'Nepodporovaná metoda nebo akce.'});
  } catch(error:any) {
    console.error('Inventory API error:',error);
    return res.status(500).json({error:error?.message||'Chyba skladového systému.'});
  }
}
