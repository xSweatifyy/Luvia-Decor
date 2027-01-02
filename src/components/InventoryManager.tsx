import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Package, Search, Plus, Minus, Save, History, RefreshCw, AlertTriangle, ClipboardCheck, LockKeyhole, FileDown, CheckCircle2, XCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Product } from '../types';
import { downloadElementPdf } from '../utils/downloadElementPdf';

type MovementTotals = { received:number; issued:number };
type Movement = { id:number; product_id:string; sku?:string; product_title?:string; quantity_delta:number|string; quantity_before:number|string; quantity_after:number|string; reason:string; source:string; reference_id?:string; created_by?:string; created_at:string };
type Summary = { productCount:number; trackedCount:number; untrackedCount:number; totalQuantity:number; negativeCount:number; zeroCount:number; lowCount:number; purchaseValue:number|null; purchaseValuedCount:number; missingPurchasePrice:number; saleValue:number|null; saleValuedCount:number };
type Closure = { id:string; createdAt:string; createdBy:string; title?:string; summary:Summary };
type StockAlert = { id:string; order_id:string; product_id:string; sku?:string; title:string; available:number|string; requested:number|string; projected:number|string; created_at:string; acknowledged_at?:string|null; acknowledged_by?:string|null };
type CountItem = { productId:string; sku:string; title:string; systemQuantity:number|null; actualQuantity:number|null; purchasePrice:number|null; salePrice:number|null; countedAt?:string; countedBy?:string };
type InventorySession = { id:string; title:string; status:string; createdAt:string; items:CountItem[]; };

const money=(value:number|null|undefined)=>value===null||value===undefined?'—':Number(value).toLocaleString('cs-CZ',{style:'currency',currency:'CZK',maximumFractionDigits:2});
const stockValue=(p:Product)=>p.stockQuantity===undefined||p.stockQuantity===null||!Number.isFinite(Number(p.stockQuantity))?null:Number(p.stockQuantity);
const purchaseValue=(p:Product)=>{const v=(p as any).purchasePrice??(p as any).costPrice??(p as any).buyPrice;return v===undefined||v===null||v===''||!Number.isFinite(Number(v))?null:Number(v)};

export const InventoryManager: React.FC = () => {
  const { products, updateProductItem, setProducts, addToast, adminUser } = useApp();
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState<'all'|'tracked'|'untracked'|'low'|'empty'|'negative'>('all');
  const [drafts,setDrafts] = useState<Record<string,string>>({});
  const [purchaseDrafts,setPurchaseDrafts] = useState<Record<string,string>>({});
  const [saving,setSaving] = useState<string|null>(null);
  const [history,setHistory] = useState<Movement[]>([]);
  const [movementTotals,setMovementTotals] = useState<Record<string,MovementTotals>>({});
  const [historyLoading,setHistoryLoading] = useState(false);
  const [selected,setSelected] = useState<string>('');
  const [reason,setReason] = useState('Ruční úprava skladu');
  const [writeoffProductId,setWriteoffProductId] = useState('');
  const [writeoffQuantity,setWriteoffQuantity] = useState('1');
  const [writeoffReason,setWriteoffReason] = useState('Ztráta / poškození zboží');
  const [closures,setClosures] = useState<Closure[]>([]);
  const [alerts,setAlerts] = useState<StockAlert[]>([]);
  const [sessions,setSessions] = useState<InventorySession[]>([]);
  const [session,setSession] = useState<InventorySession|null>(null);
  const [countDrafts,setCountDrafts] = useState<Record<string,string>>({});
  const [reportLoading,setReportLoading] = useState(false);
  const [working,setWorking] = useState(false);
  const [pdfLoading,setPdfLoading] = useState(false);
  const pdfReportRef = useRef<HTMLDivElement>(null);
  const canEdit = adminUser?.role === 'admin' || adminUser?.role === 'editor';

  const summary=useMemo<Summary>(() => {
    const tracked=products.filter(p=>stockValue(p)!==null);
    const purchaseRows=tracked.filter(p=>purchaseValue(p)!==null);
    const saleRows=tracked.filter(p=>Number.isFinite(Number(p.price)));
    return {
      productCount:products.length,trackedCount:tracked.length,untrackedCount:products.length-tracked.length,
      totalQuantity:tracked.reduce((sum,p)=>sum+Number(p.stockQuantity),0),
      negativeCount:tracked.filter(p=>Number(p.stockQuantity)<0).length,
      zeroCount:tracked.filter(p=>Number(p.stockQuantity)===0).length,
      lowCount:tracked.filter(p=>Number(p.stockQuantity)>0&&Number(p.stockQuantity)<=5).length,
      purchaseValue:purchaseRows.reduce((sum,p)=>sum+Number(purchaseValue(p))*Number(p.stockQuantity),0),
      purchaseValuedCount:purchaseRows.length,missingPurchasePrice:tracked.length-purchaseRows.length,
      saleValue:saleRows.reduce((sum,p)=>sum+Number(p.price)*Number(p.stockQuantity),0),saleValuedCount:saleRows.length
    };
  },[products]);

  const filtered = useMemo(() => products.filter(product => {
    const stock=stockValue(product); const q=query.trim().toLocaleLowerCase('cs');
    const matches=!q||[product.title,product.sku,product.id].some(value=>String(value||'').toLocaleLowerCase('cs').includes(q));
    const status=filter==='all'||(filter==='tracked'&&stock!==null)||(filter==='untracked'&&stock===null)||(filter==='low'&&stock!==null&&stock>0&&stock<=5)||(filter==='empty'&&stock===0)||(filter==='negative'&&stock!==null&&stock<0);
    return matches&&status;
  }),[products,query,filter]);

  const loadHistory=async()=>{
    setHistoryLoading(true);
    try{
      const url=selected?'/api/products?action=history&productId='+encodeURIComponent(selected)+'&limit=80':'/api/products?action=history&limit=80';
      const [response,totalsResponse]=await Promise.all([fetch(url,{cache:'no-store'}),fetch('/api/products?action=movement-totals',{cache:'no-store'})]);
      const [data,totalsData]=await Promise.all([response.json(),totalsResponse.json()]);
      if(!response.ok)throw new Error(data.error||'Historii skladu se nepodařilo načíst.');
      if(!totalsResponse.ok)throw new Error(totalsData.error||'Souhrn skladových pohybů se nepodařilo načíst.');
      setHistory(Array.isArray(data)?data:[]);setMovementTotals(totalsData&&typeof totalsData==='object'?totalsData:{});
    }catch(error:any){addToast('error','Historie skladu',error?.message||'Načtení historie selhalo.');}
    finally{setHistoryLoading(false);}
  };
  const loadReports=async()=>{
    setReportLoading(true);
    try{
      const authQuery='&adminUser='+encodeURIComponent(JSON.stringify(adminUser||{}));
      const [c,s,a]=await Promise.all([fetch('/api/products?action=closures'+authQuery,{cache:'no-store'}),fetch('/api/products?action=sessions'+authQuery,{cache:'no-store'}),fetch('/api/products?action=alerts'+authQuery,{cache:'no-store'})]);
      const [cd,sd,ad]=await Promise.all([c.json(),s.json(),a.json()]);
      if(!c.ok)throw new Error(cd.error||'Uzávěrky se nepodařilo načíst.');
      if(!s.ok)throw new Error(sd.error||'Inventury se nepodařilo načíst.');
      if(!a.ok)throw new Error(ad.error||'Upozornění skladu se nepodařilo načíst.');
      setClosures(Array.isArray(cd)?cd:[]);setSessions(Array.isArray(sd)?sd:[]);setAlerts(Array.isArray(ad)?ad:[]);
      const open=(Array.isArray(sd)?sd:[]).find((x:any)=>x.status==='open');
      if(open){setSession(open);setCountDrafts(Object.fromEntries((open.items||[]).filter((x:any)=>x.actualQuantity!==null&&x.actualQuantity!==undefined).map((x:any)=>[x.productId,String(x.actualQuantity)])));}else{setSession(null);setCountDrafts({});}
    }catch(error:any){addToast('error','Skladové protokoly',error?.message||'Načtení protokolů selhalo.');}
    finally{setReportLoading(false);}
  };
  useEffect(()=>{void loadHistory();void loadReports();},[selected]);
  useEffect(()=>{const refresh=()=>{void loadHistory();void loadReports();};window.addEventListener('luvia:realtime-change',refresh);return()=>window.removeEventListener('luvia:realtime-change',refresh);},[selected,adminUser?.email,adminUser?.role]);
  useEffect(()=>{const timer=window.setInterval(()=>{void loadReports();},60000);return()=>window.clearInterval(timer);},[]);

  const saveQuantity=async(product:Product,value:number,focusNext=false)=>{
    if(!canEdit)return;
    if(!Number.isInteger(value)){addToast('error','Neplatný počet','Sklad musí být celé číslo.');return;}
    setSaving(product.id);
    try{
      await updateProductItem(product.id,{stockQuantity:value,inStock:value>0,...({stockReason:reason,stockSource:'manual'} as any)});
      setDrafts(prev=>({...prev,[product.id]:String(value)}));
      addToast('success','Sklad uložen',product.title+': '+value+' ks.');void loadHistory();
      if(focusNext)window.requestAnimationFrame(()=>{const inputs=Array.from(document.querySelectorAll<HTMLInputElement>('[data-stock-input="true"]'));const index=inputs.findIndex(input=>input.dataset.productId===product.id);const next=inputs[index+1];if(next){next.focus();next.select();}});
    }catch(error:any){addToast('error','Sklad se nepodařilo uložit',error?.message||'Zkuste to znovu.');}
    finally{setSaving(null);}
  };
  const adjust=async(product:Product,delta:number)=>{
    if(!canEdit||saving===product.id)return;
    setSaving(product.id);
    try{
      const response=await fetch('/api/products?action=stock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({productId:product.id,delta,product,reason:delta>0?'Ruční příjem zboží':'Ruční výdej zboží',source:'manual',adminUser})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.error||'Skladový pohyb se nepodařilo uložit.');
      // The delta endpoint already committed the movement atomically. Do not send a
      // second absolute stock write here: another app could have changed the stock
      // between the two requests, and that second write would overwrite its movement.
      const savedProduct=(result.product&&typeof result.product==='object'?result.product:{...product,stockQuantity:Number(result.stockQuantity),inStock:Number(result.stockQuantity)>0}) as Product;
      setProducts(prev=>prev.map(item=>item.id===product.id?{...item,...savedProduct,stockQuantity:Number(result.stockQuantity),inStock:Number(result.stockQuantity)>0}:item));
      setDrafts(prev=>({...prev,[product.id]:String(result.stockQuantity)}));
      addToast('success',delta>0?'Příjem zboží uložen':'Výdej zboží uložen',product.title+': '+result.stockQuantity+' ks.');void loadHistory();
    }catch(error:any){addToast('error','Skladový pohyb se nepodařilo uložit',error?.message||'Zkuste to znovu.');}
    finally{setSaving(null);}
  };
  const writeOff=async()=>{
    if(!canEdit||saving)return;
    const product=products.find(item=>item.id===writeoffProductId);const quantity=Number(writeoffQuantity);
    if(!product||!Number.isInteger(quantity)||quantity<=0){addToast('error','Neplatný odpis','Vyber produkt a zadej kladný počet kusů.');return;}
    setSaving(product.id);
    try{const response=await fetch('/api/products?action=writeoff',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({adminUser,productId:product.id,quantity,reason:writeoffReason})});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Odpis se nepodařilo uložit.');
      setProducts(prev=>prev.map(item=>item.id===product.id?{...item,...result.product,stockQuantity:Number(result.stockQuantity),inStock:Number(result.stockQuantity)>0}:item));setDrafts(prev=>({...prev,[product.id]:String(result.stockQuantity)}));
      addToast('success','Odpis zboží uložen',product.title+': −'+quantity+' ks, nový stav '+result.stockQuantity+' ks.');void loadHistory();
    }catch(error:any){addToast('error','Odpis zboží',error?.message||'Operace selhala.');}finally{setSaving(null);}
  };
  const savePurchasePrice=async(product:Product)=>{
    if(!canEdit)return;
    const raw=purchaseDrafts[product.id]??(purchaseValue(product)===null?'':String(purchaseValue(product)));
    const value=raw.trim()===''?undefined:Number(raw);
    if(value!==undefined&&(!Number.isFinite(value)||value<0)){addToast('error','Neplatná nákupní cena','Zadejte nezápornou cenu nebo pole ponechte prázdné.');return;}
    setSaving(product.id);
    try{
      await updateProductItem(product.id,{purchasePrice:value??null} as any);
      setPurchaseDrafts(prev=>({...prev,[product.id]:value===undefined?'':String(value)}));
      addToast('success','Nákupní cena uložena',product.title); 
    }catch(error:any){addToast('error','Nákupní cenu se nepodařilo uložit',error?.message||'Zkuste to znovu.');}
    finally{setSaving(null);}
  };
  const createClosure=async()=>{
    if(!canEdit||working)return;setWorking(true);
    try{
      const response=await fetch('/api/products?action=close',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({adminUser,title:'Uzávěrka skladu'})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Uzávěrku se nepodařilo vytvořit.');
      addToast('success','Uzávěrka vytvořena','Stav skladu byl bezpečně uložen do historie.');
      await loadReports();
      await exportPdf();
    }catch(error:any){addToast('error','Uzávěrka skladu',error?.message||'Operace selhala.');}
    finally{setWorking(false);}
  };
  const startInventory=async()=>{
    if(!canEdit||working)return;
    if(session?.status==='open'){addToast('info','Inventura již probíhá','Nejdříve dokončete nebo pokračujte v otevřené inventuře.');return;}
    setWorking(true);
    try{
      const response=await fetch('/api/products?action=start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({adminUser,title:'Inventura skladu'})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Inventuru se nepodařilo zahájit.');
      const next={...data,status:'open'} as InventorySession;setSession(next);setCountDrafts({});
      addToast('success','Inventura zahájena',next.items.length+' položek čeká na fyzické spočítání.');
      await loadReports();
    }catch(error:any){addToast('error','Inventura',error?.message||'Operace selhala.');}
    finally{setWorking(false);}
  };
  const saveCount=async(item:CountItem)=>{
    if(!session||!canEdit)return;
    const raw=countDrafts[item.productId]??(item.actualQuantity===null?'':String(item.actualQuantity));
    const value=Number(raw);
    if(raw.trim()===''||!Number.isInteger(value)||value<0){addToast('error','Neplatný počet','Zadejte nezáporný celý počet kusů.');return;}
    setSaving(item.productId);
    try{
      const response=await fetch('/api/products?action=count',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({adminUser,sessionId:session.id,productId:item.productId,actualQuantity:value})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Počet se nepodařilo uložit.');
      setSession(prev=>prev?({...prev,items:prev.items.map(x=>x.productId===item.productId?{...x,...data.item}:x)}):prev);
      addToast('success','Počet uložen',item.title+': '+value+' ks.');
    }catch(error:any){addToast('error','Inventura',error?.message||'Uložení počtu selhalo.');}
    finally{setSaving(null);}
  };
  const finalizeInventory=async()=>{
    if(!session||!canEdit||working)return;
    const remaining=session.items.filter(x=>x.actualQuantity===null||x.actualQuantity===undefined).length;
    if(remaining){addToast('error','Inventura není kompletní','Ještě je potřeba spočítat '+remaining+' položek.');return;}
    if(!window.confirm('Opravdu uzavřít inventuru a propsat skutečné počty do skladu? Tato akce vytvoří skladové pohyby.'))return;
    setWorking(true);
    try{
      const response=await fetch('/api/products?action=finalize',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({adminUser,sessionId:session.id})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Inventuru se nepodařilo uzavřít.');
      setProducts(prev=>prev.map(product=>{const counted=session.items.find(item=>item.productId===product.id);if(!counted)return product;const variance=Number(counted.actualQuantity)-Number(counted.systemQuantity??0);const next=Number(product.stockQuantity??0)+variance;return {...product,stockQuantity:next,inStock:next>0};}));
      setSession(null);setCountDrafts({});
      addToast('success','Inventura uzavřena',data.summary?.differences+' rozdílových položek bylo zapsáno do skladu.');
      await loadReports();void loadHistory();
    }catch(error:any){addToast('error','Uzavření inventury',error?.message||'Operace selhala.');}
    finally{setWorking(false);}
  };

  const acknowledgeAlert=async(alertId:string)=>{
    try{
      const response=await fetch('/api/products?action=acknowledge',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({adminUser,alertId})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Upozornění se nepodařilo potvrdit.');
      setAlerts(prev=>prev.map(a=>a.id===alertId?{...a,acknowledged_at:new Date().toISOString(),acknowledged_by:adminUser?.email}:a));
    }catch(error:any){addToast('error','Upozornění skladu',error?.message||'Operace selhala.');}
  };
  const activeAlerts=alerts.filter(a=>!a.acknowledged_at);
  const alertProductIds=new Set(activeAlerts.map(a=>a.product_id));
  const exportPdf=async()=>{if(pdfLoading)return;setPdfLoading(true);try{await downloadElementPdf(pdfReportRef.current,'Luvia-Decor-sklad-'+new Date().toISOString().slice(0,10)+'.pdf','landscape');addToast('success','PDF připraven','Skladový výpis byl stažen do zařízení.');}catch(error:any){addToast('error','Export PDF',error?.message||'PDF se nepodařilo vytvořit.');}finally{setPdfLoading(false);}};
  const differenceCount=session?.items.filter(x=>x.actualQuantity!==null&&x.actualQuantity!==undefined&&Number(x.systemQuantity??0)!==Number(x.actualQuantity)).length||0;
  const countedCount=session?.items.filter(x=>x.actualQuantity!==null&&x.actualQuantity!==undefined).length||0;

  return <section className="inventory-manager mx-auto max-w-7xl space-y-5">
    <style>{`@page{size:A4 landscape;margin:12mm}@media print{html,body{background:#fff!important;color:#111!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}.inventory-manager{max-width:none!important;width:100%!important;margin:0!important;padding:0!important}.inventory-manager .no-print{display:none!important}.inventory-manager .print-only{display:block!important}.inventory-manager .overflow-x-auto,.inventory-manager .overflow-y-auto{max-height:none!important;overflow:visible!important}.inventory-manager table{width:100%!important;min-width:0!important;border-collapse:collapse!important;font-size:8pt!important;table-layout:auto!important}.inventory-manager thead{display:table-header-group!important}.inventory-manager tr{break-inside:avoid!important;page-break-inside:avoid!important}.inventory-manager th,.inventory-manager td{padding:5px 6px!important;border-bottom:1px solid #ddd!important;vertical-align:top!important}.inventory-manager .rounded-3xl,.inventory-manager .rounded-2xl,.inventory-manager .rounded-xl{background:#fff!important;color:#111!important;border:1px solid #ccc!important;box-shadow:none!important;break-inside:avoid!important}.inventory-manager .text-white,.inventory-manager .text-emerald-700,.inventory-manager .text-rose-700,.inventory-manager .text-amber-700{color:#111!important}.inventory-manager .print-only h2{margin:0 0 8px!important}.inventory-manager .print-only p{margin:6px 0!important;color:#222!important}}`}</style>
    <div className="rounded-3xl bg-[#2D2723] p-6 sm:p-8 text-white">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div><div className="flex items-center gap-3"><Package className="h-7 w-7 text-[#ead8bf]"/><div><p className="text-xs uppercase tracking-[.2em] text-[#d9c4a8]">Evidence zásob</p><h2 className="text-2xl font-bold">Sklad produktů</h2></div></div><p className="mt-3 max-w-3xl text-sm leading-6 text-white/75">Kompletní evidence zásob, ocenění skladu, uzávěrky, inventury a historie skladových pohybů.</p></div>
        <div className="no-print flex flex-wrap gap-2"><button type="button" onClick={()=>void exportPdf()} disabled={pdfLoading} className="inline-flex items-center gap-2 rounded-xl border border-white/25 px-4 py-2.5 text-sm font-bold hover:bg-white/10 disabled:opacity-50"><FileDown className="h-4 w-4"/>{pdfLoading?"Vytvářím PDF…":"Stáhnout PDF"}</button><button type="button" disabled={!canEdit||working} onClick={()=>void createClosure()} className="inline-flex items-center gap-2 rounded-xl bg-[#ead8bf] px-4 py-2.5 text-sm font-bold text-[#2D2723] disabled:opacity-50"><LockKeyhole className="h-4 w-4"/>Uzávěrka skladu</button></div>
      </div>
    </div>

    <div className="no-print rounded-2xl border border-rose-200 bg-rose-50 p-4 sm:p-5"><div className="mb-3"><h3 className="font-bold text-rose-900">Odpis zboží</h3><p className="text-xs text-rose-800">Poškození, ztráta, likvidace nebo jiný důvod. Odpis se zapíše do historie a sklad může klesnout i do záporných hodnot.</p></div><div className="grid gap-3 sm:grid-cols-[minmax(0,1.4fr)_120px_minmax(0,1fr)_auto]"><select disabled={!canEdit} value={writeoffProductId} onChange={e=>setWriteoffProductId(e.target.value)} className="rounded-xl border border-rose-200 bg-white px-3 py-2.5 text-sm"><option value="">Vyber produkt…</option>{products.slice().sort((a,b)=>a.title.localeCompare(b.title,'cs')).map(p=><option key={p.id} value={p.id}>{p.title} · {stockValue(p)??0} ks</option>)}</select><input disabled={!canEdit} type="number" min="1" step="1" value={writeoffQuantity} onChange={e=>setWriteoffQuantity(e.target.value)} className="rounded-xl border border-rose-200 bg-white px-3 py-2.5 text-sm" aria-label="Počet kusů k odpisu"/><input disabled={!canEdit} value={writeoffReason} onChange={e=>setWriteoffReason(e.target.value)} maxLength={240} placeholder="Důvod odpisu" className="rounded-xl border border-rose-200 bg-white px-3 py-2.5 text-sm"/><button type="button" disabled={!canEdit||saving!==null||!writeoffProductId} onClick={()=>void writeOff()} className="rounded-xl bg-rose-800 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">Zapsat odpis</button></div></div>

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4"><p className="text-xs text-[#817367]">Celkem produktů</p><p className="mt-1 text-2xl font-bold text-[#2D2723]">{summary.productCount}</p><p className="text-xs text-[#817367]">{summary.trackedCount} s evidovaným množstvím</p></div>
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4"><p className="text-xs text-[#817367]">Celkem kusů</p><p className="mt-1 text-2xl font-bold text-[#2D2723]">{summary.totalQuantity.toLocaleString('cs-CZ')}</p><p className="text-xs text-[#817367]">{summary.untrackedCount} bez skladové evidence</p></div>
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4"><p className="text-xs text-[#817367]">Nákupní hodnota skladu</p><p className="mt-1 text-xl font-bold text-[#2D2723]">{money(summary.purchaseValue)}</p><p className="text-xs text-[#817367]">{summary.missingPurchasePrice} položek bez nákupní ceny</p></div>
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4"><p className="text-xs text-[#817367]">Prodejní hodnota skladu</p><p className="mt-1 text-xl font-bold text-[#2D2723]">{money(summary.saleValue)}</p><p className="text-xs text-[#817367]">{summary.saleValuedCount} oceněných položek</p></div>
    </div>

    {activeAlerts.length>0&&<div className="rounded-2xl border-2 border-red-500 bg-red-50 p-4 text-red-900"><div className="flex items-center gap-2 font-bold"><AlertTriangle className="h-5 w-5"/>SKLADOVÁ UPOZORNĚNÍ – VYŽADUJÍ KONTROLU</div><p className="mt-1 text-sm">Objednávky, které by překročily dostupné zásoby. Zákaznická objednávka byla zablokována a upozornění odesláno ateliéru.</p><div className="mt-3 space-y-2">{activeAlerts.map(alert=><div key={alert.id} className="flex flex-col gap-2 rounded-xl border border-red-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-bold">{alert.title}</p><p className="text-xs">Objednávka {alert.order_id} · Dostupné {Number(alert.available)} ks · Požadováno {Number(alert.requested)} ks · Výsledek {Number(alert.projected)} ks</p><p className="text-[10px] text-[#817367]">{new Date(alert.created_at).toLocaleString('cs-CZ')} · SKU {alert.sku||'—'}</p></div>{canEdit&&<button type="button" onClick={()=>void acknowledgeAlert(alert.id)} className="no-print rounded-lg bg-red-700 px-3 py-2 text-xs font-bold text-white">Potvrdit vyřešení</button>}</div>)}</div></div>}
    {summary.negativeCount>0&&<div className="rounded-2xl border-2 border-red-500 bg-red-50 p-4 text-red-900"><div className="flex items-center gap-2 font-bold"><AlertTriangle className="h-5 w-5"/>KRITICKÝ STAV – ZÁPORNÝ SKLAD</div><p className="mt-1 text-sm">Nalezeno {summary.negativeCount} produktů se záporným množstvím. Zkontrolujte červeně označené položky a opravte sklad.</p></div>}

    <div className="no-print grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4"><p className="text-xs text-[#817367]">Nízký stav (1–5 ks)</p><p className="mt-1 text-2xl font-bold text-amber-700">{summary.lowCount}</p></div>
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4"><p className="text-xs text-[#817367]">Vyprodáno</p><p className="mt-1 text-2xl font-bold text-rose-700">{summary.zeroCount}</p></div>
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4"><p className="text-xs text-[#817367]">Bez nákupní ceny</p><p className="mt-1 text-2xl font-bold text-amber-700">{summary.missingPurchasePrice}</p></div>
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4"><p className="text-xs text-[#817367]">Záporný sklad</p><p className="mt-1 text-2xl font-bold text-red-700">{summary.negativeCount}</p></div>
    </div>

    <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4 sm:p-5 space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><h3 className="font-bold text-[#2D2723]">Kompletní výpis skladu</h3><p className="text-xs text-[#817367]">Nákupní cenu lze doplnit přímo u produktu. Změny se ukládají do produktové karty.</p></div><div className="no-print flex gap-2"><button type="button" onClick={()=>void exportPdf()} disabled={pdfLoading} className="inline-flex items-center gap-2 rounded-lg border border-[#d9cbbd] px-3 py-2 text-xs font-bold disabled:opacity-50"><FileDown className="h-4 w-4"/>{pdfLoading?"Vytvářím PDF…":"Stáhnout PDF"}</button><button type="button" onClick={()=>{void loadHistory();void loadReports();}} className="inline-flex items-center gap-2 rounded-lg border border-[#d9cbbd] px-3 py-2 text-xs font-bold"><RefreshCw className="h-4 w-4"/>Obnovit</button></div></div>
      <div className="no-print flex flex-col gap-3 sm:flex-row"><div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a7b6e]"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Hledat produkt, SKU nebo ID…" className="w-full rounded-xl border border-[#d9cbbd] py-2.5 pl-9 pr-3 text-sm"/></div><select value={filter} onChange={e=>setFilter(e.target.value as any)} className="rounded-xl border border-[#d9cbbd] bg-white px-3 py-2.5 text-sm"><option value="all">Všechny položky</option><option value="tracked">Sklad evidován</option><option value="untracked">Sklad není nastaven</option><option value="low">Nízký stav (1–5)</option><option value="empty">Vyprodáno</option><option value="negative">Záporný sklad</option></select></div>
      {canEdit&&<label className="no-print block text-xs font-semibold text-[#67594e]">Důvod ručního nastavení počtu kusů<input value={reason} onChange={e=>setReason(e.target.value)} className="mt-1 w-full rounded-xl border border-[#d9cbbd] px-3 py-2 text-sm" maxLength={240}/></label>}
      <div className="overflow-x-auto"><table className="w-full min-w-[1120px] text-left text-xs"><thead><tr className="border-b border-[#e8dfd5] text-[#817367]"><th className="py-2 pr-3">Produkt / SKU</th><th className="py-2 pr-3">Přijato ks</th><th className="py-2 pr-3">Vydáno ks</th><th className="py-2 pr-3">Mínusový sklad ks</th><th className="py-2 pr-3">Celkem ks</th><th className="py-2 pr-3">Nákupní cena / ks</th><th className="py-2 pr-3">Prodejní cena / ks</th><th className="py-2 pr-3">Nákupní hodnota</th><th className="py-2 pr-3">Prodejní hodnota</th><th className="no-print py-2">Úpravy</th></tr></thead><tbody>
        {filtered.map(product=>{
          const stock=stockValue(product);const movement=movementTotals[product.id]||{received:0,issued:0};const minusStock=stock!==null&&stock<0?Math.abs(stock):0;const purchase=purchaseValue(product);const sale=Number.isFinite(Number(product.price))?Number(product.price):null;const negative=stock!==null&&stock<0;const alert=alertProductIds.has(product.id);const draft=purchaseDrafts[product.id]??(purchase===null?'':String(purchase));const tracked=stock!==null;
          return <tr key={product.id} className={`border-b border-[#f1ebe4] ${negative||alert?'bg-red-50 text-red-900':stock===0?'bg-rose-50/50':''}`}>
            <td className="py-2 pr-3"><div className="flex items-start gap-3"><div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-[#e6ddd2] bg-[#f7f3ee]">{(product.imageUrl||product.gallery?.[0])?<img src={product.imageUrl||product.gallery?.[0]} alt={product.title} loading="lazy" className="h-full w-full object-cover"/>:<div className="flex h-full items-center justify-center text-[10px] text-[#817367]">Bez foto</div>}</div><div className="min-w-0"><div className="font-bold">{product.title}</div><div className="mt-1 text-[10px] text-[#817367]">{product.sku?'SKU: '+product.sku+' · ':''}{product.id}</div>{negative&&<div className="mt-1 font-bold text-red-700">CHYBA: SKLAD JE V MÍNUSU</div>}{alert&&<div className="mt-1 font-bold text-red-700">UPOZORNĚNÍ: OBJEDNÁVKA BY ZPŮSOBILA ZÁPORNÝ SKLAD</div>}</div></div></td>
            <td className="py-2 pr-3 font-semibold text-emerald-700">{tracked?movement.received+' ks':'—'}</td><td className="py-2 pr-3 font-semibold text-amber-700">{tracked?movement.issued+' ks':'—'}</td><td className="py-2 pr-3 font-bold text-red-700">{tracked?minusStock+' ks':'—'}</td><td className={`py-2 pr-3 font-bold ${negative||alert?'text-red-700':stock===0?'text-rose-700':stock!==null&&stock<=5?'text-amber-700':'text-emerald-700'}`}>{tracked?stock+' ks':'Neevidováno'}</td>
            <td className="py-2 pr-3">{canEdit?<div className="no-print flex items-center gap-1"><input aria-label={'Nákupní cena '+product.title} type="number" min="0" step="0.01" value={draft} onChange={e=>setPurchaseDrafts(prev=>({...prev,[product.id]:e.target.value}))} placeholder="Doplnit" className="w-24 rounded-md border border-[#d9cbbd] px-2 py-1"/><button type="button" disabled={saving===product.id} onClick={()=>void savePurchasePrice(product)} className="rounded-md bg-[#2D2723] px-2 py-1 text-white disabled:opacity-40"><Save className="h-3 w-3"/></button></div>:money(purchase)}<span className="print-only hidden">{money(purchase)}</span></td>
            <td className="py-2 pr-3">{money(sale)}</td><td className="py-2 pr-3">{tracked&&purchase!==null?money(purchase*stock):'—'}</td><td className="py-2 pr-3">{tracked&&sale!==null?money(sale*stock):'—'}</td>
            <td className="no-print py-2"><div className="flex items-center gap-1"><button type="button" disabled={!canEdit||!tracked||stock===null||saving===product.id} onClick={()=>void adjust(product,-1)} title="Odečíst 1 kus" className="rounded-md border border-[#d9cbbd] p-1.5 disabled:opacity-40"><Minus className="h-3.5 w-3.5"/></button><input aria-label={'Počet kusů '+product.title} data-stock-input="true" data-product-id={product.id} disabled={!canEdit} type="number" step="1" value={drafts[product.id]??(tracked?String(stock):'')} onChange={e=>setDrafts(prev=>({...prev,[product.id]:e.target.value}))} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();const value=Number(drafts[product.id]??stock);if(Number.isInteger(value))void saveQuantity(product,value,true);}}} className="w-16 rounded-md border border-[#d9cbbd] px-1 py-1.5 text-center"/><button type="button" disabled={!canEdit||saving===product.id} onClick={()=>void adjust(product,1)} title="Přidat 1 kus" className="rounded-md border border-[#d9cbbd] p-1.5 disabled:opacity-40"><Plus className="h-3.5 w-3.5"/></button><button type="button" disabled={!canEdit||saving===product.id||!tracked&&drafts[product.id]===undefined||!(drafts[product.id]??String(stock??'')).trim()||!Number.isInteger(Number(drafts[product.id]??stock))} onClick={()=>void saveQuantity(product,Number(drafts[product.id]??stock))} className="rounded-md bg-[#2D2723] px-2 py-1.5 text-white disabled:opacity-40"><Save className="h-3.5 w-3.5"/></button></div></td>
          </tr>;
        })}
        {!filtered.length&&<tr><td colSpan={10} className="py-8 text-center text-[#817367]">Žádné produkty neodpovídají filtru.</td></tr>}
      </tbody></table></div>
      <div ref={pdfReportRef} style={{position:"fixed",left:"-20000px",top:0,width:"1100px",padding:"34px",background:"#fff",color:"#211b17",fontFamily:"Arial,sans-serif",zIndex:-1}}>
      <div style={{borderBottom:"3px solid #2D2723",paddingBottom:"16px",marginBottom:"20px"}}><div style={{fontSize:"12px",letterSpacing:"3px",color:"#8c7355",fontWeight:700}}>LUVIA DECOR · INTERNÍ EVIDENCE</div><h1 style={{fontSize:"28px",margin:"8px 0"}}>Skladový výpis</h1><p style={{fontSize:"12px",color:"#665b52"}}>Vygenerováno: {new Date().toLocaleString("cs-CZ")} · {selected?products.find(p=>p.id===selected)?.title||selected:"Všechny produkty"}</p></div>
      <div style={{display:"flex",gap:"18px",marginBottom:"22px"}}>{[["Počet produktů",summary.productCount],["Evidované kusy",summary.totalQuantity],["Nákupní hodnota",money(summary.purchaseValue)],["Prodejní hodnota",money(summary.saleValue)]].map(([label,value])=><div key={String(label)} style={{flex:1,border:"1px solid #ddd",padding:"12px"}}><div style={{fontSize:"11px",color:"#76685c"}}>{label}</div><b style={{fontSize:"17px"}}>{value}</b></div>)}</div>
      <h2 style={{fontSize:"18px",margin:"20px 0 8px"}}>Aktuální zásoby</h2><table style={{width:"100%",borderCollapse:"collapse",fontSize:"11px"}}><thead><tr>{["Produkt","SKU","Dostupnost","Nákupní cena","Prodejní cena"].map(x=><th key={x} style={{textAlign:"left",padding:"8px",borderBottom:"2px solid #555",background:"#f1ece6"}}>{x}</th>)}</tr></thead><tbody>{products.map(p=><tr key={p.id}><td style={{padding:"7px",borderBottom:"1px solid #ddd"}}>{p.title}</td><td style={{padding:"7px",borderBottom:"1px solid #ddd"}}>{p.sku||"—"}</td><td style={{padding:"7px",borderBottom:"1px solid #ddd"}}>{stockValue(p)===null?"Neevidováno":stockValue(p)+" ks"}</td><td style={{padding:"7px",borderBottom:"1px solid #ddd"}}>{money(purchaseValue(p))}</td><td style={{padding:"7px",borderBottom:"1px solid #ddd"}}>{money(Number(p.price)||0)}</td></tr>)}</tbody></table>
      <h2 style={{fontSize:"18px",margin:"24px 0 8px"}}>Historie skladových pohybů</h2><table style={{width:"100%",borderCollapse:"collapse",fontSize:"10px"}}><thead><tr>{["Datum a čas","Produkt","SKU","Změna","Stav po změně","Důvod","Zdroj","Provedl"].map(x=><th key={x} style={{textAlign:"left",padding:"7px",borderBottom:"2px solid #555",background:"#f1ece6"}}>{x}</th>)}</tr></thead><tbody>{history.map(row=><tr key={row.id}><td style={{padding:"6px",borderBottom:"1px solid #ddd"}}>{new Date(row.created_at).toLocaleString("cs-CZ")}</td><td style={{padding:"6px",borderBottom:"1px solid #ddd"}}>{row.product_title||row.product_id}</td><td style={{padding:"6px",borderBottom:"1px solid #ddd"}}>{row.sku||"—"}</td><td style={{padding:"6px",borderBottom:"1px solid #ddd"}}>{Number(row.quantity_delta)>0?"+":""}{Number(row.quantity_delta)} ks</td><td style={{padding:"6px",borderBottom:"1px solid #ddd"}}>{Number(row.quantity_after)} ks</td><td style={{padding:"6px",borderBottom:"1px solid #ddd"}}>{row.reason}</td><td style={{padding:"6px",borderBottom:"1px solid #ddd"}}>{row.source}</td><td style={{padding:"6px",borderBottom:"1px solid #ddd"}}>{row.created_by||"Automaticky"}</td></tr>)}</tbody></table>{!history.length&&<p>Žádné skladové pohyby.</p>}
    </div>
    </div>
    <div className="no-print flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs leading-5 text-sky-950"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/>Objednávka, která by způsobila záporný sklad, se nepřijme. Ateliér dostane okamžité e-mailové upozornění s požadovaným a dostupným množstvím. Červeně se zobrazují i případné již existující záporné stavy.</div>
  </section>;
};
