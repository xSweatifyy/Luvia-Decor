import React,{useCallback,useEffect,useState} from 'react';
import {ClipboardList,Plus,Save,RefreshCw,CalendarDays,Truck} from 'lucide-react';
import {useApp} from '../context/AppContext';

type OrderingNote={id:string;title:string;supplier:string;details:string;neededBy:string;status:'planned'|'ordered'|'received';createdAt:string;updatedAt:string};
const statusLabel=(s:OrderingNote['status'])=>s==='ordered'?'Objednáno':s==='received'?'Přijato':'K objednání';
const blank=():OrderingNote=>({id:'order-note-'+Date.now()+'-'+Math.random().toString(36).slice(2,7),title:'',supplier:'',details:'',neededBy:'',status:'planned',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});

export const OrderingNotesManager:React.FC=()=>{
 const {adminUser,addToast}=useApp();
 const [items,setItems]=useState<OrderingNote[]>([]);
 const [draft,setDraft]=useState<OrderingNote>(blank);
 const [loading,setLoading]=useState(true);
 const [saving,setSaving]=useState(false);
 const canEdit=adminUser?.role==='admin'||adminUser?.role==='editor';
 const load=useCallback(async()=>{
  setLoading(true);
  try{const r=await fetch('/api/admin-data?collection=ordering_notes',{credentials:'same-origin',cache:'no-store'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Poznámky se nepodařilo načíst.');setItems(Array.isArray(d)?d:[]);}
  catch(e:any){addToast('error','Objednávání zboží',e?.message||'Načtení selhalo.');}
  finally{setLoading(false);}
 },[adminUser?.email,adminUser?.role]);
 useEffect(()=>{void load();const refresh=()=>void load();window.addEventListener('luvia:realtime-change',refresh);return()=>window.removeEventListener('luvia:realtime-change',refresh);},[load]);
 const save=async()=>{
  if(!canEdit||saving)return;
  if(!draft.title.trim()){addToast('error','Chybí název','Vyplň název zboží nebo materiálu.');return;}
  setSaving(true);
  try{const next={...draft,title:draft.title.trim(),supplier:draft.supplier.trim(),details:draft.details.trim(),updatedAt:new Date().toISOString()};
   const r=await fetch('/api/admin-data?collection=ordering_notes',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({item:next})});
   const d=await r.json();if(!r.ok)throw new Error(d.error||'Poznámku se nepodařilo uložit.');
   setItems(prev=>[d,...prev.filter(x=>x.id!==d.id)].sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))));
   setDraft(blank());addToast('success','Poznámka uložena','Záznam objednávání zboží byl uložen.'); 
  }catch(e:any){addToast('error','Uložení poznámky',e?.message||'Uložení selhalo.');}
  finally{setSaving(false);}
 };
 const edit=(item:OrderingNote)=>setDraft({...item});
 return <section className="mx-auto max-w-7xl space-y-5">
  <div className="rounded-3xl bg-[#2D2723] p-6 text-white sm:p-8"><div className="flex items-center gap-3"><ClipboardList className="h-8 w-8 text-[#ead8bf]"/><div><p className="text-xs uppercase tracking-[.2em] text-[#d9c4a8]">Interní poznámky</p><h2 className="text-2xl font-bold">Poznámky · Objednávání zboží</h2></div></div><p className="mt-2 text-sm text-white/70">Seznam zboží a materiálu, který je potřeba objednat, včetně dodavatelů, termínů a poznámek.</p></div>
  <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,.8fr)]">
   <div className="rounded-2xl border border-[#e6ddd2] bg-white p-5 space-y-3">
    <div className="flex items-center justify-between"><h3 className="font-bold">{items.some(x=>x.id===draft.id)?'Upravit poznámku':'Nová objednávková poznámka'}</h3><button type="button" onClick={()=>setDraft(blank())} className="rounded-lg border px-3 py-2 text-xs">Nový záznam</button></div>
    <label className="block text-xs font-semibold">Zboží / materiál<input disabled={!canEdit} value={draft.title} onChange={e=>setDraft(p=>({...p,title:e.target.value}))} placeholder="Např. floristická pěna, stuhy, svíčky…" className="mt-1 w-full rounded-xl border p-3 text-sm"/></label>
    <label className="block text-xs font-semibold">Dodavatel<input disabled={!canEdit} value={draft.supplier} onChange={e=>setDraft(p=>({...p,supplier:e.target.value}))} placeholder="Název dodavatele" className="mt-1 w-full rounded-xl border p-3 text-sm"/></label>
    <label className="block text-xs font-semibold">Poznámky / množství / cena / odkaz<textarea disabled={!canEdit} value={draft.details} onChange={e=>setDraft(p=>({...p,details:e.target.value}))} rows={5} placeholder="Co objednat, kolik kusů, varianta, cena, odkaz…" className="mt-1 w-full rounded-xl border p-3 text-sm"/></label>
    <div className="grid gap-3 sm:grid-cols-2"><label className="block text-xs font-semibold">Potřebovat do<input disabled={!canEdit} type="date" value={draft.neededBy} onChange={e=>setDraft(p=>({...p,neededBy:e.target.value}))} className="mt-1 w-full rounded-xl border p-3 text-sm"/></label><label className="block text-xs font-semibold">Stav<select disabled={!canEdit} value={draft.status} onChange={e=>setDraft(p=>({...p,status:e.target.value as OrderingNote['status']}))} className="mt-1 w-full rounded-xl border p-3 text-sm"><option value="planned">K objednání</option><option value="ordered">Objednáno</option><option value="received">Přijato</option></select></label></div>
    <button type="button" disabled={!canEdit||saving} onClick={()=>void save()} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D2723] px-4 py-3 text-sm font-bold text-white disabled:opacity-50"><Save className="h-4 w-4"/>{saving?'Ukládám…':'Uložit poznámku'}</button>
    {!canEdit&&<p className="text-xs text-[#8c7355]">Režim pouze pro čtení.</p>}
   </div>
   <div className="rounded-2xl border border-[#e6ddd2] bg-white p-5"><div className="mb-4 flex items-center justify-between"><div><h3 className="font-bold">Uložené poznámky</h3><p className="text-xs text-[#817367]">{items.length} záznamů</p></div><button type="button" onClick={()=>void load()} className="rounded-lg border p-2" title="Obnovit"><RefreshCw className="h-4 w-4"/></button></div>
    {loading?<p className="py-8 text-center text-sm text-[#817367]">Načítám…</p>:items.length?<div className="space-y-2">{items.map(item=><button type="button" key={item.id} onClick={()=>edit(item)} className={'w-full rounded-xl border p-3 text-left transition hover:border-[#9b8064] '+(draft.id===item.id?'border-[#9b8064] bg-[#f7f3ee]':'border-[#eee5db]')}><div className="flex items-start justify-between gap-2"><div className="font-bold text-sm">{item.title}</div><span className="shrink-0 rounded-full bg-[#f2ece4] px-2 py-1 text-[10px] font-bold">{statusLabel(item.status)}</span></div>{item.supplier&&<p className="mt-1 flex items-center gap-1 text-xs text-[#8c7355]"><Truck className="h-3 w-3"/>{item.supplier}</p>}{item.neededBy&&<p className="mt-1 flex items-center gap-1 text-xs text-[#817367]"><CalendarDays className="h-3 w-3"/>{item.neededBy}</p>}{item.details&&<p className="mt-2 whitespace-pre-wrap text-xs text-[#67594e]">{item.details}</p>}</button>)}</div>:<p className="py-8 text-center text-sm text-[#817367]">Zatím tu nejsou žádné poznámky.</p>}
   </div>
  </div>
 </section>;
};
