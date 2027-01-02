import { Product, Order, SiteConfig, GalleryItem, Review, AdminUser, Coupon } from '../types';
import { initialSiteConfig } from '../data/initialData';

const API = '/api';
function clean<T>(value:T):T {
  if (Array.isArray(value)) return value.map(clean).filter(v => v !== undefined) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string,unknown>).filter(([,v])=>v!==undefined).map(([k,v])=>[k,clean(v)])) as T;
  return value;
}
async function request<T>(path:string, init:RequestInit={}):Promise<T> {
  const response=await fetch(path,{...init,cache:'no-store',headers:{'Content-Type':'application/json','Cache-Control':'no-cache',...(init.headers||{})}});
  const raw=await response.text(); let data:any={};
  try{data=raw?JSON.parse(raw):{}}catch{data={error:raw.slice(0,300)}}
  if(!response.ok) throw new Error(data?.error||data?.message||`API ${response.status} při ${init.method||'GET'} ${path}`);
  return data as T;
}
function poll<T>(path:string,callback:(items:T)=>void,interval=5000, fallback?:T):()=>void {
  let stopped=false,busy=false,hasLoaded=false,refreshQueued=false;
  const load=async()=>{
    if(stopped)return;
    if(busy){refreshQueued=true;return;}
    busy=true;
    try{
      const data=await request<T>(path);
      if(!stopped){callback(data);hasLoaded=true;}
    }catch(error){
      console.error('Načítání '+path+' selhalo:',error);
      // Keep the last known good data on transient failures. Only use the
      // fallback before the first successful load.
      if(!stopped&&!hasLoaded&&fallback!==undefined)callback(fallback);
    }finally{
      busy=false;
      if(refreshQueued&&!stopped){refreshQueued=false;void load();}
    }
  };
  void load();
  const onRealtimeChange=()=>{void load();};
  window.addEventListener('luvia:realtime-change',onRealtimeChange);
  const timer=window.setInterval(load,interval);
  return()=>{stopped=true;window.clearInterval(timer);window.removeEventListener('luvia:realtime-change',onRealtimeChange);};
}
function collectionPath(collection:string){return `${API}/admin-data?collection=${encodeURIComponent(collection)}`;}
async function saveCollection<T extends {id:string}>(collection:string,item:T):Promise<T>{return request<T>(API+'/admin-data',{method:'POST',body:JSON.stringify({collection,item:clean(item)})});}
async function deleteCollection(collection:string,id:string):Promise<void>{await request(API+`/admin-data?collection=${encodeURIComponent(collection)}&id=${encodeURIComponent(id)}`,{method:'DELETE'});}
// Neon is the canonical store. Startup must remain read-only and public-safe;
// legacy Firestore migration is intentionally not run automatically.
export function initializeFirestoreIfNeeded():Promise<void>{ return Promise.resolve(); }

export function subscribeProducts(callback:(products:Product[])=>void):()=>void{
 return poll<any[]>(API+'/products',rows=>{const products=(Array.isArray(rows)?rows:[]).map((item:any)=>{
  const candidates=[item?.imageUrl,item?.image,...(Array.isArray(item?.images)?item.images:[]),...(Array.isArray(item?.gallery)?item.gallery:[])];
  const images=[...new Set(candidates.filter((url:unknown):url is string=>typeof url==='string'&&url.trim()).map((url:string)=>url.trim()))];
  return {...item,id:String(item?.id||''),price:Number(item?.price)||0,compareAtPrice:item?.compareAtPrice?Number(item.compareAtPrice):undefined,inStock:item?.inStock!==false,featured:Boolean(item?.featured),isPriceFrom:Boolean(item?.isPriceFrom),pricePrefix:item?.isPriceFrom?(item?.pricePrefix||'Od'):undefined,imageUrl:images[0]||'',images,gallery:images};
 }).filter((p:Product)=>p.id);products.sort((a:Product,b:Product)=>String(a.title||'').localeCompare(String(b.title||''),'cs'));callback(products)},5000,[]);
}
export async function saveProductToFirestore(product:Product):Promise<Product>{const id=product.id||`prod-${Date.now()}`;const data=clean({...product,id,updatedAt:new Date().toISOString()});return request<Product>(API+'/products',{method:'POST',body:JSON.stringify(data)});}
export async function updateProductInFirestore(id:string,updates:Partial<Product>):Promise<Product>{return request<Product>(API+`/products?id=${encodeURIComponent(id)}`,{method:'PUT',body:JSON.stringify(clean({...updates,id}))});}
export async function deleteProductFromFirestore(id:string):Promise<boolean>{await request(API+`/products/${encodeURIComponent(id)}`,{method:'DELETE'});return true;}

export function subscribeOrders(callback:(orders:Order[])=>void):()=>void{return poll<Order[]>(API+'/orders',items=>{const rows=Array.isArray(items)?items:[];rows.sort((a,b)=>new Date(b.createdAt).getTime()-new Date(a.createdAt).getTime());callback(rows)},5000,[]);}
export async function createOrderInFirestore(order:Order):Promise<Order>{const saved=await request<any>(API+'/orders',{method:'POST',body:JSON.stringify(order)});return saved.order||saved;}
export async function updateOrderStatusInFirestore(orderId:string,status:Order['status']):Promise<void>{await request(API+'/order-status',{method:'POST',body:JSON.stringify({orderId,status})});}

export function subscribeSiteConfig(callback:(config:SiteConfig)=>void):()=>void{return poll<SiteConfig>(API+'/config',value=>{if(value&&Object.keys(value as any).length)callback(value);else callback(initialSiteConfig)},5000,initialSiteConfig);}
export async function updateSiteConfigInFirestore(updates:Partial<SiteConfig>):Promise<SiteConfig>{return request<SiteConfig>(API+'/config',{method:'PUT',body:JSON.stringify(clean(updates))});}

export function subscribeGallery(callback:(items:GalleryItem[])=>void):()=>void{return poll<GalleryItem[]>(API+'/gallery',items=>callback(Array.isArray(items)?items:[]),5000,[]);}
export async function saveGalleryItemToFirestore(item:GalleryItem):Promise<GalleryItem>{const id=item.id||`gal-${Date.now()}`;return request<GalleryItem>(API+'/gallery',{method:'POST',body:JSON.stringify(clean({...item,id}))});}
export async function deleteGalleryItemFromFirestore(id:string):Promise<boolean>{await request(API+`/gallery?id=${encodeURIComponent(id)}`,{method:'DELETE'});return true;}

export function subscribeReviews(callback:(items:Review[])=>void):()=>void{return poll<Review[]>(collectionPath('reviews'),items=>callback(Array.isArray(items)?items:[]),5000,[]);}
export async function saveReviewToFirestore(item:Review):Promise<Review>{return saveCollection('reviews',{...item,id:item.id||`rev-${Date.now()}`});}
export async function deleteReviewFromFirestore(id:string):Promise<boolean>{await deleteCollection('reviews',id);return true;}

export function subscribeAdminUsers(callback:(items:AdminUser[])=>void):()=>void {
 return poll<AdminUser[]>(API+'/auth?action=users', items=>callback(Array.isArray(items)?items:[]), 5000, []);
}
export async function saveAdminUserToFirestore(user:AdminUser&{password?:string}):Promise<AdminUser> {
 const email=user.email.toLowerCase().trim();
 const data:any={...user,id:user.id||undefined,email,name:user.name||email.split('@')[0],role:user.role||'editor',
  profileRole:user.profileRole||'Ostatní personál',profileNotes:user.profileNotes||'',profilePhone:user.profilePhone||'',profileTitle:user.profileTitle||''};
 if(user.password) data.password=user.password;
 return request<AdminUser>(API+'/auth?action=users',{method:'POST',body:JSON.stringify(clean(data))});
}
export async function deleteAdminUserFromFirestore(id:string):Promise<boolean> {
 await request(API+'/auth?action=users&id='+encodeURIComponent(id),{method:'DELETE'});
 return true;
}

export function subscribeCoupons(callback:(items:Coupon[])=>void):()=>void{return poll<Coupon[]>(API+'/coupons',items=>callback(Array.isArray(items)?items:[]),5000,[]);}
export async function saveCouponToFirestore(coupon:Coupon):Promise<Coupon>{const id=coupon.id||`cup-${Date.now()}`;return request<Coupon>(API+'/coupons',{method:'POST',body:JSON.stringify(clean({...coupon,id}))});}
export async function deleteCouponFromFirestore(id:string):Promise<boolean>{await request(API+`/coupons?id=${encodeURIComponent(id)}`,{method:'DELETE'});return true;}
export async function findCouponByCodeInFirestore(code:string):Promise<Coupon|null>{const cleanCode=String(code||'').trim().toUpperCase();if(!cleanCode)return null;const rows=await request<Coupon[]>(API+'/coupons');return rows.find(c=>String(c.code||'').trim().toUpperCase()===cleanCode&&c.active!==false)||null;}

export interface ChangelogEntry{id:string;title:string;category:string;description:string;createdAt:string;updatedAt?:string;authorName:string;authorEmail:string;}
export function subscribeChangelog(callback:(items:ChangelogEntry[])=>void):()=>void{return poll<ChangelogEntry[]>(collectionPath('admin_changelog'),items=>{const rows=Array.isArray(items)?items:[];rows.sort((a,b)=>new Date(b.createdAt).getTime()-new Date(a.createdAt).getTime());callback(rows)},5000,[]);}
export async function saveChangelogEntry(entry:ChangelogEntry):Promise<ChangelogEntry>{return saveCollection('admin_changelog',{...entry,id:entry.id||`log-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,updatedAt:new Date().toISOString()});}
export async function deleteChangelogEntry(id:string):Promise<void>{await deleteCollection('admin_changelog',id);}
