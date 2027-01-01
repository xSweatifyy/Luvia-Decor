import React, { useEffect, useMemo, useState } from 'react';
import { Package, Search, Plus, Minus, Save, History, RefreshCw, AlertTriangle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Product } from '../types';

type Movement = { id:number; product_id:string; sku?:string; product_title?:string; quantity_delta:number|string; quantity_before:number|string; quantity_after:number|string; reason:string; source:string; reference_id?:string; created_by?:string; created_at:string };

export const InventoryManager: React.FC = () => {
  const { products, updateProductItem, addToast, adminUser } = useApp();
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState<'all'|'tracked'|'untracked'|'low'|'empty'>('all');
  const [drafts,setDrafts] = useState<Record<string,string>>({});
  const [saving,setSaving] = useState<string|null>(null);
  const [history,setHistory] = useState<Movement[]>([]);
  const [historyLoading,setHistoryLoading] = useState(false);
  const [selected,setSelected] = useState<string>('');
  const [reason,setReason] = useState('Ruční úprava skladu');
  const canEdit = adminUser?.role === 'admin' || adminUser?.role === 'editor';

  const filtered = useMemo(() => products.filter(product => {
    const stock = product.stockQuantity;
    const q = query.trim().toLocaleLowerCase('cs');
    const matches = !q || [product.title,product.sku,product.id].some(value => String(value||'').toLocaleLowerCase('cs').includes(q));
    const status = filter === 'all' || (filter === 'tracked' && Number.isFinite(Number(stock))) || (filter === 'untracked' && (stock === undefined || stock === null)) || (filter === 'low' && Number.isFinite(Number(stock)) && Number(stock)>0 && Number(stock)<=5) || (filter === 'empty' && Number(stock)===0);
    return matches && status;
  }),[products,query,filter]);

  const counts = useMemo(() => ({
    total:products.length,
    tracked:products.filter(p=>p.stockQuantity!==undefined&&p.stockQuantity!==null&&Number.isFinite(Number(p.stockQuantity))).length,
    empty:products.filter(p=>Number(p.stockQuantity)===0).length,
    low:products.filter(p=>Number(p.stockQuantity)>0&&Number(p.stockQuantity)<=5).length,
  }),[products]);

  const loadHistory = async () => {
    setHistoryLoading(true);
    try {
      const url = selected ? `/api/products?action=history&productId=${encodeURIComponent(selected)}&limit=40` : '/api/products?action=history&limit=40';
      const response = await fetch(url,{cache:'no-store'});
      const data = await response.json();
      if(!response.ok) throw new Error(data.error||'Historii skladu se nepodařilo načíst.');
      setHistory(Array.isArray(data)?data:[]);
    } catch(error:any) { addToast('error','Historie skladu',error?.message||'Načtení historie selhalo.'); }
    finally { setHistoryLoading(false); }
  };
  useEffect(()=>{void loadHistory();},[selected]);

  const saveQuantity = async (product:Product, value:number) => {
    if(!canEdit) return;
    if(!Number.isInteger(value)||value<0) { addToast('error','Neplatný počet','Sklad musí být nezáporné celé číslo.'); return; }
    setSaving(product.id);
    try {
      await updateProductItem(product.id,{stockQuantity:value,inStock:value>0,...({stockReason:reason,stockSource:'manual'} as any)});
      setDrafts(prev=>({...prev,[product.id]:String(value)}));
      addToast('success','Sklad uložen',`${product.title}: ${value} ks.`);
      void loadHistory();
    } catch(error:any) { addToast('error','Sklad se nepodařilo uložit',error?.message||'Zkuste to znovu.'); }
    finally { setSaving(null); }
  };

  const adjust = async (product:Product,delta:number) => {
    if(!canEdit||saving===product.id)return;
    setSaving(product.id);
    try {
      const response=await fetch('/api/products?action=stock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({productId:product.id,delta,product,reason:delta>0?'Ruční příjem zboží':'Ruční výdej zboží',source:'manual',adminUser})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.error||'Skladový pohyb se nepodařilo uložit.');
      await updateProductItem(product.id,{stockQuantity:Number(result.stockQuantity),inStock:Number(result.stockQuantity)>0});
      setDrafts(prev=>({...prev,[product.id]:String(result.stockQuantity)}));
      addToast('success',delta>0?'Příjem zboží uložen':'Výdej zboží uložen',`${product.title}: ${result.stockQuantity} ks.`);
      void loadHistory();
    } catch(error:any) { addToast('error','Skladový pohyb se nepodařilo uložit',error?.message||'Zkuste to znovu.'); }
    finally { setSaving(null); }
  };

  return <section className="mx-auto max-w-6xl space-y-5">
    <div className="rounded-3xl bg-[#2D2723] p-6 sm:p-8 text-white">
      <div className="flex items-center gap-3"><Package className="h-7 w-7 text-[#ead8bf]"/><div><p className="text-xs uppercase tracking-[.2em] text-[#d9c4a8]">Evidence zásob</p><h2 className="text-2xl font-bold">Sklad produktů</h2></div></div>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-white/75">Aktuální dostupné kusy, ruční příjem a výdej a historie každé skladové změny. Objednávky odečítají evidované zásoby automaticky.</p>
    </div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {[['Všechny produkty',counts.total],['S evidovaným skladem',counts.tracked],['Nízký stav (1–5 ks)',counts.low],['Vyprodáno',counts.empty]].map(([label,value])=><div key={String(label)} className="rounded-2xl border border-[#e6ddd2] bg-white p-4"><p className="text-xs text-[#817367]">{label}</p><p className="mt-1 text-2xl font-bold text-[#2D2723]">{value}</p></div>)}
    </div>
    <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4 sm:p-5 space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a7b6e]"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Hledat produkt, SKU nebo ID…" className="w-full rounded-xl border border-[#d9cbbd] py-2.5 pl-9 pr-3 text-sm"/></div>
        <select value={filter} onChange={e=>setFilter(e.target.value as any)} className="rounded-xl border border-[#d9cbbd] bg-white px-3 py-2.5 text-sm"><option value="all">Všechny položky</option><option value="tracked">Sklad evidován</option><option value="untracked">Sklad není nastaven</option><option value="low">Nízký stav (1–5)</option><option value="empty">Vyprodáno</option></select>
      </div>
      {canEdit&&<label className="block text-xs font-semibold text-[#67594e]">Důvod ručního nastavení počtu kusů<input value={reason} onChange={e=>setReason(e.target.value)} className="mt-1 w-full rounded-xl border border-[#d9cbbd] px-3 py-2 text-sm" maxLength={240}/></label>}
      {!canEdit&&<p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">Účet má pouze oprávnění pro čtení. Sklad lze upravovat s rolí Majitel nebo editor.</p>}
      <div className="max-h-[720px] space-y-2 overflow-y-auto pr-1">
        {filtered.map(product=>{
          const tracked=product.stockQuantity!==undefined&&product.stockQuantity!==null&&Number.isFinite(Number(product.stockQuantity));
          const current=tracked?Number(product.stockQuantity):0;
          const value=drafts[product.id]??(tracked?String(current):'');
          return <div key={product.id} className="grid gap-3 rounded-xl border border-[#eee5dc] p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="min-w-0"><p className="truncate text-sm font-bold text-[#2D2723]">{product.title}</p><p className="mt-1 text-xs text-[#817367]">{product.sku? `SKU: ${product.sku} · `:''}ID: {product.id}</p><p className={`mt-1 text-xs font-semibold ${!tracked?'text-amber-700':current===0?'text-rose-700':current<=5?'text-amber-700':'text-emerald-700'}`}>{tracked?`${current} ks skladem`:'Skladové množství není nastaveno'}</p></div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={!canEdit||!tracked||current<=0||saving===product.id} onClick={()=>adjust(product,-1)} className="rounded-lg border border-[#d9cbbd] p-2 disabled:opacity-40" title="Odečíst 1 kus"><Minus className="h-4 w-4"/></button>
              <input aria-label={`Počet kusů ${product.title}`} disabled={!canEdit} type="number" min="0" step="1" value={value} onChange={e=>setDrafts(prev=>({...prev,[product.id]:e.target.value}))} placeholder="Zadat ks" className="w-24 rounded-lg border border-[#d9cbbd] px-2 py-2 text-center text-sm tabular-nums"/>
              <button type="button" disabled={!canEdit||saving===product.id} onClick={()=>adjust(product,1)} className="rounded-lg border border-[#d9cbbd] p-2 disabled:opacity-40" title="Přidat 1 kus"><Plus className="h-4 w-4"/></button>
              <button type="button" disabled={!canEdit||saving===product.id||value.trim()===''||!Number.isInteger(Number(value))||Number(value)<0} onClick={()=>void saveQuantity(product,Number(value))} className="inline-flex items-center gap-1 rounded-lg bg-[#2D2723] px-3 py-2 text-xs font-bold text-white disabled:opacity-40"><Save className="h-3.5 w-3.5"/>{saving===product.id?'Ukládám':'Uložit'}</button>
              <button type="button" onClick={()=>setSelected(product.id)} className={`rounded-lg border p-2 ${selected===product.id?'border-[#8C7355] bg-[#f7f3ee]':'border-[#d9cbbd]'}`} title="Zobrazit historii"><History className="h-4 w-4"/></button>
            </div>
          </div>;
        })}
        {!filtered.length&&<p className="py-8 text-center text-sm text-[#817367]">Žádné produkty neodpovídají filtru.</p>}
      </div>
    </div>
    <div className="rounded-2xl border border-[#e6ddd2] bg-white p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3"><div><h3 className="font-bold text-[#2D2723]">Historie skladových pohybů</h3><p className="text-xs text-[#817367]">{selected?products.find(p=>p.id===selected)?.title||selected:'Posledních 40 pohybů napříč produkty'}</p></div><button type="button" onClick={()=>void loadHistory()} disabled={historyLoading} className="inline-flex items-center gap-2 rounded-lg border border-[#d9cbbd] px-3 py-2 text-xs font-bold"><RefreshCw className={`h-3.5 w-3.5 ${historyLoading?'animate-spin':''}`}/>Obnovit</button></div>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs"><thead><tr className="border-b border-[#eee5dc] text-[#817367]"><th className="py-2 pr-3">Datum</th><th className="py-2 pr-3">Produkt</th><th className="py-2 pr-3">Změna</th><th className="py-2 pr-3">Stav po změně</th><th className="py-2 pr-3">Důvod / zdroj</th><th className="py-2">Provedl</th></tr></thead><tbody>{history.map(row=><tr key={row.id} className="border-b border-[#f2ece4]"><td className="py-2 pr-3 whitespace-nowrap">{new Date(row.created_at).toLocaleString('cs-CZ')}</td><td className="py-2 pr-3">{row.product_title||row.product_id}</td><td className={`py-2 pr-3 font-bold ${Number(row.quantity_delta)>=0?'text-emerald-700':'text-rose-700'}`}>{Number(row.quantity_delta)>0?'+':''}{Number(row.quantity_delta)} ks</td><td className="py-2 pr-3">{Number(row.quantity_after)} ks</td><td className="py-2 pr-3">{row.reason} · {row.source}</td><td className="py-2">{row.created_by||'Automaticky'}</td></tr>)}</tbody></table>{!history.length&&<p className="py-5 text-center text-xs text-[#817367]">Zatím žádné skladové pohyby.</p>}</div>
    </div>
    <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs leading-5 text-sky-950"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/>Položky bez nastaveného množství zatím nemají aktivní hlídání skladového limitu. Jejich skutečné počty doplňte ručně nebo importem z TRELLu.</div>
  </section>;
};
