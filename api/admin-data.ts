import type { VercelRequest, VercelResponse } from '@vercel/node';
import { neon } from '@neondatabase/serverless';
const sql=neon(process.env.DATABASE_URL||'');
const allowed=new Set(['reviews','admin_users','admin_changelog']);
function send(res:VercelResponse,status:number,body:unknown){res.setHeader('Cache-Control','no-store, no-cache, must-revalidate');res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Methods','GET, POST, DELETE, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');return res.status(status).json(body);}
async function ensure(){await sql`CREATE TABLE IF NOT EXISTS admin_data (collection TEXT NOT NULL,id TEXT NOT NULL,data JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(collection,id))`;}
export default async function handler(req:VercelRequest,res:VercelResponse){
 if(req.method==='OPTIONS')return res.status(204).end();
 try{
  await ensure();
  const collection=String(req.query.collection||req.body?.collection||'');
  if(!allowed.has(collection))return send(res,400,{error:'Nepovolená datová kolekce.'});
  const id=String(req.query.id||'');
  if(req.method==='GET'){
   const rows=await sql`SELECT id,data FROM admin_data WHERE collection=${collection} ORDER BY created_at DESC`;
   return send(res,200,rows.map((r:any)=>({...((r.data&&typeof r.data==='object')?r.data:{}),id:r.id})));
  }
  if(req.method==='POST'){
   const item=req.body?.item;
   if(!item||typeof item!=='object'||Array.isArray(item))return send(res,400,{error:'Chybí ukládaný záznam.'});
   const itemId=String(item.id||item.email||'').trim();
   if(!itemId)return send(res,400,{error:'Záznam nemá ID.'});
   if(String(req.query.ifMissing||'')==='true')await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collection},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO NOTHING`;else await sql`INSERT INTO admin_data(collection,id,data) VALUES(${collection},${itemId},${JSON.stringify({...item,id:itemId})}::jsonb) ON CONFLICT(collection,id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
   return send(res,200,{...item,id:itemId});
  }
  if(req.method==='DELETE'){
   if(!id)return send(res,400,{error:'Chybí ID záznamu.'});
   await sql`DELETE FROM admin_data WHERE collection=${collection} AND id=${id}`;
   return send(res,200,{success:true});
  }
  return send(res,405,{error:'Metoda není podporovaná.'});
 }catch(error:any){console.error('Admin data API error:',error);return send(res,500,{error:error?.message||'Uložení administrativních dat selhalo.'});}
}
