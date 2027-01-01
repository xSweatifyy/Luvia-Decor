import type { VercelRequest,VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
const sql=neon(process.env.DATABASE_URL||'');
const allowed=new Set(['config','gallery','orders','coupons','reviews','admin_users','admin_changelog']);
function send(res:VercelResponse,status:number,body:unknown){res.setHeader('Cache-Control','no-store');return res.status(status).json(body);}
export default async function handler(req:VercelRequest,res:VercelResponse){
 if(req.method!=='POST')return send(res,405,{error:'Metoda není podporovaná.'});
 try{
  const payload=req.body||{};const summary:Record<string,number>={};
  if(payload.config&&typeof payload.config==='object'){
   await sql`CREATE TABLE IF NOT EXISTS app_state(id INT PRIMARY KEY,data JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
   const rows=await sql`SELECT data FROM app_state WHERE id=1`;
   if(!rows.length)await sql`INSERT INTO app_state(id,data) VALUES(1,${JSON.stringify(payload.config)}::jsonb) ON CONFLICT(id) DO NOTHING`;
   else if(!rows[0].data||JSON.stringify(rows[0].data)==='{}')await sql`UPDATE app_state SET data=${JSON.stringify(payload.config)}::jsonb,updated_at=NOW() WHERE id=1 AND data='{}'::jsonb`;
   summary.config=1;
  }
  const gallery=Array.isArray(payload.gallery)?payload.gallery:[];
  if(gallery.length){await sql`CREATE TABLE IF NOT EXISTS gallery(id TEXT PRIMARY KEY,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;for(const x of gallery){if(!x?.id)continue;await sql`INSERT INTO gallery(id,data) VALUES(${String(x.id)},${JSON.stringify(x)}::jsonb) ON CONFLICT(id) DO NOTHING`;}summary.gallery=gallery.length;}
  const orders=Array.isArray(payload.orders)?payload.orders:[];
  if(orders.length){await sql`CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT`;for(const x of orders){if(!x?.id)continue;await sql`INSERT INTO orders(id,data) VALUES(${String(x.id)},${JSON.stringify(x)}::jsonb) ON CONFLICT(id) DO NOTHING`;}summary.orders=orders.length;}
  const coupons=Array.isArray(payload.coupons)?payload.coupons:[];
  if(coupons.length){
   await sql`CREATE TABLE IF NOT EXISTS coupons(id TEXT PRIMARY KEY,code TEXT UNIQUE NOT NULL,type TEXT NOT NULL,value NUMERIC NOT NULL,active BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),note TEXT)`;
   for(const x of coupons){const code=String(x?.code||'').trim().toUpperCase();if(!code||!x?.id)continue;const note=String(x.note||'');const value=Number(x.value)||0;if(value<0)continue;
    await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ`;await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`;await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS category_ids JSONB NOT NULL DEFAULT '[]'::jsonb`;await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS remaining_value NUMERIC`;await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS security_code TEXT`;await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS max_uses INTEGER`;await sql`ALTER TABLE coupons ADD COLUMN IF NOT EXISTS uses_count INTEGER NOT NULL DEFAULT 0`;
    await sql`INSERT INTO coupons(id,code,type,value,active,note,starts_at,expires_at,category_ids,remaining_value,security_code,max_uses,uses_count) VALUES(${String(x.id)},${code},${String(x.type||'percent')},${value},${x.active!==false},${note},${x.startsAt?new Date(x.startsAt):null},${x.expiresAt?new Date(x.expiresAt):null},${JSON.stringify(Array.isArray(x.categoryIds)?x.categoryIds:[])}::jsonb,${x.remainingValue==null?null:Number(x.remainingValue)},${x.securityCode||null},${x.maxUses==null?null:Number(x.maxUses)},${Number(x.usesCount)||0}) ON CONFLICT(code) DO NOTHING`;
   }summary.coupons=coupons.length;
  }
  for(const name of ['reviews','admin_users','admin_changelog'] as const){
   const rows=Array.isArray(payload[name])?payload[name]:[];if(!rows.length)continue;
   await sql`CREATE TABLE IF NOT EXISTS admin_data(collection TEXT NOT NULL,id TEXT NOT NULL,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(collection,id))`;
   for(const x of rows){const id=String(x?.id||x?.email||'');if(!id)continue;await sql`INSERT INTO admin_data(collection,id,data) VALUES(${name},${id},${JSON.stringify({...x,id})}::jsonb) ON CONFLICT(collection,id) DO NOTHING`;}
   summary[name]=rows.length;
  }
  return send(res,200,{success:true,imported:summary,mode:'insert-only'});
 }catch(error:any){console.error('Admin legacy migration failed:',error);return send(res,500,{error:error?.message||'Migrace původních dat selhala.'});}
}
