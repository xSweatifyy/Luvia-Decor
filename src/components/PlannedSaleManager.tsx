import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Percent, Save, Trash2, PauseCircle, PlayCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';

const toLocalInput = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const toIso = (value: string) => value ? new Date(value).toISOString() : '';

export const PlannedSaleManager: React.FC = () => {
  const { adminUser, config, updateConfigState, addToast } = useApp();
  const saved = config.plannedSale || null;
  const [title, setTitle] = useState(saved?.title || 'Velká sleva');
  const [discountPercent, setDiscountPercent] = useState(String(saved?.discountPercent ?? 12));
  const [startsAt, setStartsAt] = useState(toLocalInput(saved?.startsAt));
  const [endsAt, setEndsAt] = useState(toLocalInput(saved?.endsAt));
  const [enabled, setEnabled] = useState(saved?.enabled ?? true);
  const [saving, setSaving] = useState(false);
  const [clock, setClock] = useState(Date.now());

  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 15000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    setTitle(saved?.title || 'Velká sleva');
    setDiscountPercent(String(saved?.discountPercent ?? 12));
    setStartsAt(toLocalInput(saved?.startsAt));
    setEndsAt(toLocalInput(saved?.endsAt));
    setEnabled(saved?.enabled ?? true);
  }, [saved?.title, saved?.discountPercent, saved?.startsAt, saved?.endsAt, saved?.enabled]);

  const status = useMemo(() => {
    if (!saved) return 'Žádná akce není nastavena.';
    if (!saved.enabled) return 'Akce je pozastavená.';
    const start = new Date(saved.startsAt).getTime();
    const end = saved.endsAt ? new Date(saved.endsAt).getTime() : Infinity;
    if (Number.isNaN(start) || (saved.endsAt && Number.isNaN(end))) return 'Neplatné datum akce.';
    if (clock < start) return 'Naplánováno – sleva se spustí automaticky.';
    if (clock < end) return 'Akce právě probíhá.';
    return 'Akce již skončila.';
  }, [saved, clock]);

  if (adminUser?.role !== 'admin') return <div className="max-w-4xl mx-auto rounded-2xl bg-white border border-[#E8DFC8] p-6 text-sm text-stone-600">Tuto funkci může upravovat pouze hlavní administrátor.</div>;

  const save = async () => {
    const percent = Number(discountPercent);
    if (!Number.isFinite(percent) || percent <= 0 || percent >= 100) {
      addToast('error', 'Neplatná sleva', 'Zadejte procentní slevu větší než 0 a menší než 100.');
      return;
    }
    if (!startsAt || !Number.isFinite(new Date(startsAt).getTime()) || (endsAt && !Number.isFinite(new Date(endsAt).getTime()))) {
      addToast('error', 'Chybí termín', 'Vyplňte platný začátek akce.');
      return;
    }
    if (endsAt && new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
      addToast('error', 'Neplatné období', 'Konec akce musí být později než její začátek.');
      return;
    }
    setSaving(true);
    try {
      await updateConfigState({ plannedSale: { enabled, title: title.trim() || 'Časově omezená akce', discountPercent: percent, startsAt: toIso(startsAt), endsAt: endsAt ? toIso(endsAt) : null } });
      addToast('success', 'Plánovaná akce uložena', 'Ceny se automaticky změní v nastaveném termínu a po skončení se vrátí zpět.');
    } catch (error: any) {
      addToast('error', 'Akci se nepodařilo uložit', error?.message || 'Zkuste to znovu.');
    } finally { setSaving(false); }
  };

  const setPaused = async (nextEnabled: boolean) => {
    if (!saved) return;
    try {
      await updateConfigState({ plannedSale: { ...saved, enabled: nextEnabled } });
      addToast('success', nextEnabled ? 'Akce aktivována' : 'Akce pozastavena', nextEnabled ? 'Plán se znovu uplatní podle nastaveného termínu.' : 'Automatické zlevnění je vypnuté.');
    } catch (error: any) { addToast('error', 'Změnu se nepodařilo uložit', error?.message || 'Zkuste to znovu.'); }
  };

  const remove = async () => {
    if (!window.confirm('Opravdu odstranit plánovanou akci? Ceny produktů se vrátí na běžné hodnoty.')) return;
    try {
      await updateConfigState({ plannedSale: null });
      addToast('success', 'Plánovaná akce odstraněna', 'Běžné ceny produktů jsou opět aktivní.');
    } catch (error: any) { addToast('error', 'Akci se nepodařilo odstranit', error?.message || 'Zkuste to znovu.'); }
  };

  return <section className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pb-8 space-y-5">
    <div className="bg-white rounded-3xl p-6 sm:p-8 border border-[#E8DFC8] shadow-sm space-y-6">
      <div className="flex items-start gap-3 border-b border-[#F2ECE4] pb-5">
        <div className="w-11 h-11 rounded-2xl bg-[#FAF5EE] text-[#8C7355] flex items-center justify-center"><CalendarClock className="w-5 h-5"/></div>
        <div><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#8C7355]">Automatické zlevnění sortimentu</p><h2 className="font-editorial text-2xl font-bold text-[#2D2723]">Plánované plošné akce</h2><p className="text-xs text-[#7B6E63] mt-1">Jedním nastavením zlevníš všechny běžné produkty. Dárkové karty zůstanou bez slevy.</p></div>
      </div>
      <div className="rounded-2xl border border-[#E8DFC8] bg-[#FAF8F5] p-4 sm:p-5 space-y-2">
        <div className="flex items-center justify-between gap-3"><span className="text-xs font-bold uppercase tracking-wide text-[#8C7355]">Stav aktuální akce</span><span className="text-xs font-semibold text-[#2D2723]">{status}</span></div>
        {saved && <p className="text-xs text-[#7B6E63]">{saved.title} · sleva {saved.discountPercent} % · {new Date(saved.startsAt).toLocaleString('cs-CZ')} – {saved.endsAt ? new Date(saved.endsAt).toLocaleString('cs-CZ') : 'do ručního ukončení'}</p>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="text-xs font-semibold text-[#5C5046]">Název akce<input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Např. Novoroční výprodej" className="mt-1.5 w-full rounded-xl border border-[#E3DACF] bg-white px-3 py-3 text-sm"/></label>
        <label className="text-xs font-semibold text-[#5C5046]">Výše slevy (%)<span className="relative block"><input type="number" min="1" max="99" step="0.1" value={discountPercent} onChange={e=>setDiscountPercent(e.target.value)} className="mt-1.5 w-full rounded-xl border border-[#E3DACF] bg-white px-3 py-3 pr-10 text-sm"/><Percent className="absolute right-3 top-4 w-4 h-4 text-stone-400"/></span></label>
        <label className="text-xs font-semibold text-[#5C5046]">Začátek akce<input type="datetime-local" value={startsAt} onChange={e=>setStartsAt(e.target.value)} className="mt-1.5 w-full rounded-xl border border-[#E3DACF] bg-white px-3 py-3 text-sm"/></label>
        <label className="text-xs font-semibold text-[#5C5046]">Konec akce (volitelné)<input type="datetime-local" value={endsAt} onChange={e=>setEndsAt(e.target.value)} className="mt-1.5 w-full rounded-xl border border-[#E3DACF] bg-white px-3 py-3 text-sm"/><span className="block mt-1 text-[10px] font-normal text-stone-500">Bez konce poběží akce až do ručního vypnutí.</span></label>
      </div>
      <label className="flex items-start gap-3 rounded-xl border border-[#E8DFC8] p-4 cursor-pointer"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)} className="mt-0.5 accent-[#8C7355]"/><span><b className="block text-xs text-[#2D2723]">Akce je aktivní</b><span className="block text-[11px] text-[#7B6E63] mt-1">Pokud je vypnutá, plán se uloží, ale ceny se nezmění.</span></span></label>
      <div className="rounded-2xl border border-[#E8DFC8] p-4 space-y-2">
        <p className="text-xs font-bold text-[#2D2723]">Jak se akce projeví na e-shopu</p>
        <ul className="text-xs text-[#6F6257] space-y-1.5 list-disc pl-5"><li>Všechny běžné produkty budou mít automaticky sníženou cenu.</li><li>U produktu se zobrazí původní přeškrtnutá cena a nová cena.</li><li>Na kartě i v detailu produktu se zobrazí štítek AKCE −{Number(discountPercent)||0} %.</li><li>Košík a objednávka použijí zlevněnou cenu.</li><li>Dárkové karty se nezlevní a po skončení akce se ceny automaticky vrátí.</li></ul>
      </div>
      <div className="flex flex-wrap gap-2"><button type="button" onClick={save} disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-[#2D2723] px-5 py-3 text-xs font-bold text-white disabled:opacity-50"><Save className="w-4 h-4"/>{saving?'Ukládám…':'Uložit plánovanou akci'}</button>{saved && <><button type="button" onClick={()=>void setPaused(!saved.enabled)} className="inline-flex items-center gap-2 rounded-xl border border-[#E3DACF] bg-white px-4 py-3 text-xs font-semibold text-[#5C5046]">{saved.enabled?<PauseCircle className="w-4 h-4"/>:<PlayCircle className="w-4 h-4"/>}{saved.enabled?'Pozastavit':'Aktivovat'}</button><button type="button" onClick={()=>void remove()} className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-white px-4 py-3 text-xs font-semibold text-rose-700"><Trash2 className="w-4 h-4"/>Odstranit akci</button></>}</div>
    </div>
  </section>;
};
