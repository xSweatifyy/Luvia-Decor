import React, { useEffect, useRef, useState } from 'react';
import { Check, Truck, Save, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';

export type ShippingCarrierConfig = {
  enabled: boolean;
  address: number;
  pickup_point: number;
  box: number;
  codFee?: number;
  codFeeAddress?: number;
  codFeePickup?: number;
  codEnabled?: boolean;
  codAddressEnabled?: boolean;
  codPickupEnabled?: boolean;
  addressEnabled?: boolean;
  pickupEnabled?: boolean;
  boxEnabled?: boolean;
};

export type ShippingConfig = {
  initialized?: boolean;
  carriers: Record<string, ShippingCarrierConfig>;
  skCarriers?: Record<string, ShippingCarrierConfig & { codFee?: number }>;
  deCarriers?: Record<string, ShippingCarrierConfig & { codFee?: number }>;
  codEnabled?: boolean;
  personalPickup: { enabled: boolean; price: number; label: string };
};

const DEFAULT_SHIPPING: ShippingConfig = {
  initialized: true,
  carriers: {
    DPD: { enabled: true, address: 105, pickup_point: 75, box: 75 },
    PPL: { enabled: true, address: 78, pickup_point: 78, box: 78 },
    ZASILKOVNA: { enabled: true, address: 0, pickup_point: 100, box: 100 },
    PENGUINBOX: { enabled: true, address: 0, pickup_point: 59, box: 59 },
    GLS: { enabled: true, address: 68, pickup_point: 68, box: 68 },
    BALIKOVNA: { enabled: true, address: 75, pickup_point: 64, box: 64 },
    WEDO: { enabled: true, address: 75, pickup_point: 75, box: 75 },
  },
  personalPickup: { enabled: true, price: 0, label: 'Osobní odběr – Kroměříž' },
};

const normalize = (value: unknown): ShippingConfig => {
  const source = value as Partial<ShippingConfig> | null | undefined;
  // Keep the standard carriers available even when an older saved config omitted them.
  const rawCarriers = source?.carriers && typeof source.carriers === 'object'
    ? { ...DEFAULT_SHIPPING.carriers, ...source.carriers }
    : DEFAULT_SHIPPING.carriers;

  const carriers: Record<string, ShippingCarrierConfig> = {};
  Object.entries(rawCarriers).forEach(([name, cfg]) => {
    const c = cfg as Partial<ShippingCarrierConfig> | undefined;
    const canonicalName = name.toLowerCase() === 'zásilkovna' ? 'ZASILKOVNA' : name.toLowerCase() === 'penguinbox' ? 'PENGUINBOX' : name.toUpperCase();
    carriers[canonicalName] = {
      enabled: c?.enabled !== false,
      address: Math.max(0, Number(c?.address ?? 0)),
      pickup_point: Math.max(0, Number(c?.pickup_point ?? 0)),
      box: Math.max(0, Number(c?.box ?? c?.pickup_point ?? 0)),
      codFee: Math.max(0, Number((c as any)?.codFee ?? 0)),
      codFeeAddress: Math.max(0, Number((c as any)?.codFeeAddress ?? (c as any)?.codFee ?? 0)),
      codFeePickup: Math.max(0, Number((c as any)?.codFeePickup ?? (c as any)?.codFee ?? 0)),
      codEnabled: (c as any)?.codEnabled !== false,
      codAddressEnabled: (c as any)?.codAddressEnabled !== false,
      codPickupEnabled: (c as any)?.codPickupEnabled !== false,
      addressEnabled: (c as any)?.addressEnabled !== false,
      pickupEnabled: (c as any)?.pickupEnabled !== false,
      boxEnabled: (c as any)?.boxEnabled !== false,
    };
  });

  const pp = source?.personalPickup;
  const skRaw: any = (source as any)?.skCarriers || { PACKETA_SK: { enabled: true, address: 179, pickup_point: 99, box: 99, codFee: 2 } };
  const normalizeCountryCarriers = (raw: any) => Object.fromEntries(Object.entries(raw || {}).map(([name, value]: [string, any]) => [name, { enabled: value?.enabled !== false, address: Math.max(0, Number(value?.address ?? 0)), pickup_point: Math.max(0, Number(value?.pickup_point ?? 0)), box: Math.max(0, Number(value?.box ?? value?.pickup_point ?? 0)), codFee: Math.max(0, Number(value?.codFee ?? 0)), codFeeAddress: Math.max(0, Number(value?.codFeeAddress ?? value?.codFee ?? 0)), codFeePickup: Math.max(0, Number(value?.codFeePickup ?? value?.codFee ?? 0)), codEnabled: value?.codEnabled !== false, codAddressEnabled: value?.codAddressEnabled !== false, codPickupEnabled: value?.codPickupEnabled !== false, addressEnabled: value?.addressEnabled !== false, pickupEnabled: value?.pickupEnabled !== false, boxEnabled: value?.boxEnabled !== false }]));
  const skCarriers = normalizeCountryCarriers(skRaw);
  const deCarriers = normalizeCountryCarriers((source as any)?.deCarriers || { DHL_DE: { enabled: false, address: 0, pickup_point: 0, box: 0 } });
  return {
    initialized: true,
    carriers,
    skCarriers,
    deCarriers,
    codEnabled: (source as any)?.codEnabled !== false,
    personalPickup: {
      enabled: pp?.enabled !== false,
      price: Math.max(0, Number(pp?.price ?? 0)),
      label: String(pp?.label || DEFAULT_SHIPPING.personalPickup.label),
    },
  };
};

export const ShippingSettingsManager: React.FC = () => {
  const { config, updateConfigState, addToast } = useApp();
  const [shipping, setShipping] = useState<ShippingConfig>(() => normalize(config?.shipping));
  const [saving, setSaving] = useState(false);
  const [newCarrier, setNewCarrier] = useState('');
  const [newSkCarrier, setNewSkCarrier] = useState('');
  const [newDeCarrier, setNewDeCarrier] = useState('');
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (!dirtyRef.current && !saving) setShipping(normalize(config?.shipping));
  }, [config?.shipping, saving]);

  const updateShipping = (updater: (prev: ShippingConfig) => ShippingConfig) => {
    dirtyRef.current = true;
    setShipping(updater);
  };

  const updateCarrier = (name: string, patch: Partial<ShippingCarrierConfig>) => {
    updateShipping(prev => ({
      ...prev,
      carriers: {
        ...prev.carriers,
        [name]: { ...prev.carriers[name], ...patch },
      },
    }));
  };

  const addCarrier = () => {
    const name = newCarrier.trim().replace(/\s+/g, ' ');
    if (!name) { addToast('error', 'Chybí název přepravce', 'Zadejte název nového přepravce.'); return; }
    if (Object.keys(shipping.carriers || {}).some(existing => existing.toLowerCase() === name.toLowerCase())) { addToast('error', 'Přepravce již existuje', 'Tento přepravce už je v českém ceníku.'); return; }
    updateShipping(prev => ({ ...prev, carriers: { ...prev.carriers, [name]: { enabled: true, address: 0, pickup_point: 0, box: 0, addressEnabled: true, pickupEnabled: true, boxEnabled: true } } }));
    setNewCarrier('');
    addToast('success', 'Přepravce přidán', `${name} byl přidán do českého ceníku. Nezapomeňte uložit nastavení.`);
  };

  const updateSkCarrier = (name: string, patch: any) => updateShipping(prev => ({ ...prev, skCarriers: { ...(prev.skCarriers || {}), [name]: { ...(prev.skCarriers || {})[name], ...patch } } }));
  const addSkCarrier = () => { const name = newSkCarrier.trim().toUpperCase().replace(/\s+/g, '_'); if (!name) { addToast('error', 'Chybí název přepravce', 'Zadejte název nového přepravce.'); return; } if (shipping.skCarriers?.[name]) { addToast('error', 'Přepravce již existuje', 'Tento přepravce už je v slovenském ceníku.'); return; } updateShipping(prev => ({ ...prev, skCarriers: { ...(prev.skCarriers || {}), [name]: { enabled: true, address: 0, pickup_point: 0, box: 0, codFee: 0, codEnabled: true, codAddressEnabled: true, codPickupEnabled: true, addressEnabled: true, pickupEnabled: true, boxEnabled: true } } })); setNewSkCarrier(''); addToast('success', 'Přepravce přidán', `${name} byl přidán do slovenského ceníku. Nezapomeňte uložit nastavení.`); };
  const removeSkCarrier = (name: string) => updateShipping(prev => { const map = { ...(prev.skCarriers || {}) }; delete map[name]; return { ...prev, skCarriers: map }; });
  const updateDeCarrier = (name: string, patch: any) => updateShipping(prev => ({ ...prev, deCarriers: { ...(prev.deCarriers || {}), [name]: { ...(prev.deCarriers || {})[name], ...patch } } }));
  const addDeCarrier = () => { const name = newDeCarrier.trim().toUpperCase().replace(/\s+/g, '_'); if (!name) { addToast('error', 'Chybí název přepravce', 'Zadejte název nového přepravce.'); return; } if (shipping.deCarriers?.[name]) { addToast('error', 'Přepravce již existuje', 'Tento přepravce už je v německém ceníku.'); return; } updateShipping(prev => ({ ...prev, deCarriers: { ...(prev.deCarriers || {}), [name]: { enabled: true, address: 0, pickup_point: 0, box: 0, codFee: 0, codEnabled: true, codAddressEnabled: true, codPickupEnabled: true, addressEnabled: true, pickupEnabled: true, boxEnabled: true } } })); setNewDeCarrier(''); addToast('success', 'Přepravce přidán', `${name} byl přidán do německého ceníku. Nezapomeňte uložit nastavení.`); };
  const removeDeCarrier = (name: string) => updateShipping(prev => { const map = { ...(prev.deCarriers || {}) }; delete map[name]; return { ...prev, deCarriers: map }; });

  const removeCarrier = (name: string) => {
    updateShipping(prev => {
      const carriers = { ...prev.carriers };
      delete carriers[name];
      return { ...prev, carriers };
    });
  };

  const save = async () => {
    if (saving) return;
    const payload = normalize(shipping);
    setSaving(true);

    try {
      let updated: any = null;
      let lastError: unknown = null;

      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const res = await fetch('/api/config', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-cache',
            },
            cache: 'no-store',
            body: JSON.stringify({ shipping: payload }),
          });

          const text = await res.text();
          let data: any = null;
          try {
            data = text ? JSON.parse(text) : null;
          } catch {
            data = null;
          }

          if (!res.ok || !data?.shipping) {
            throw new Error(data?.error || `Server odmítl uložení nastavení dopravy (HTTP ${res.status}).`);
          }

          updated = data;
          break;
        } catch (error) {
          lastError = error;
          if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 500 * attempt));
        }
      }

      if (!updated?.shipping) {
        throw lastError instanceof Error
          ? lastError
          : new Error('Nastavení dopravy se nepodařilo uložit.');
      }

      dirtyRef.current = false;
      setShipping(normalize(updated.shipping));
      await updateConfigState(updated);
      addToast('success', 'Doprava uložena', 'Přepravci, ceny a osobní odběr byly úspěšně uloženy.');
    } catch (error: unknown) {
      addToast(
        'error',
        'Chyba při ukládání',
        error instanceof Error ? error.message : 'Nastavení dopravy se nepodařilo uložit.'
      );
    } finally {
      setSaving(false);
    }
  };

  const input = (value: number, onChange: (n: number) => void) => (
    <input
      type="number"
      min="0"
      step="1"
      value={value}
      onChange={e => onChange(Math.max(0, Number(e.target.value) || 0))}
      className="w-full px-3 py-2.5 bg-[#FAF8F5] border border-[#E3DACF] rounded-xl text-sm text-[#2D2723] focus:outline-none focus:ring-2 focus:ring-[#8C7355]/30"
    />
  );

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="bg-white rounded-3xl border border-[#E8DFC8] shadow-sm overflow-hidden">
        <div className="p-6 sm:p-8 border-b border-[#EFE7DE] bg-[#FAF7F2]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 text-[#8C7355] text-xs font-bold uppercase tracking-wider">
                <Truck className="w-4 h-4" /> Doprava a přepravci
              </div>
              <h2 className="font-editorial text-2xl sm:text-3xl font-bold text-[#2D2723] mt-2">
                Nastavení dopravy
              </h2>
              <p className="text-sm text-[#7B6E63] mt-1 max-w-2xl">
                Přidávejte, upravujte, aktivujte/deaktivujte nebo mažte přepravce a nastavujte ceny na adresu, výdejní místo a box.
              </p>
            </div>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-3 bg-[#2D2723] hover:bg-[#8C7355] text-white text-xs font-bold rounded-xl disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-4 h-4" /> {saving ? 'Ukládám…' : 'Uložit nastavení'}
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-8 space-y-6">
          <div className="rounded-2xl border border-[#E3DACF] p-5 bg-[#FAF8F5] flex items-center justify-between gap-4"><div><b>Dobírka po zaplacení přepravy</b><p className="text-xs text-[#817469] mt-1">Zákazník předem uhradí dopravu a dobírkový poplatek, zboží zaplatí dopravci.</p></div><input type="checkbox" checked={shipping.codEnabled !== false} onChange={e => updateShipping(prev => ({ ...prev, codEnabled: e.target.checked }))}/></div>
          <div className="grid gap-4">
            {Object.entries(shipping.carriers).map(([name, carrier]) => (
              <div key={name} className="rounded-2xl border border-[#E3DACF] p-5 bg-white">
                <div className="flex items-center justify-between gap-3 mb-5">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${carrier.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-400'}`}>
                      <Truck className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="font-bold text-[#2D2723]">{name === 'WEDO' ? 'One by Allegro' : name === 'BALIKOVNA' ? 'Balíkovna' : name}</div>
                      <div className="text-[11px] text-[#817469]">Přepravce pro objednávky</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#5C5046]">
                      <input
                        type="checkbox"
                        checked={carrier.enabled}
                        onChange={e => updateCarrier(name, { enabled: e.target.checked })}
                        className="accent-[#8C7355]"
                      /> Aktivní
                    </label>
                    <button
                      type="button"
                      onClick={() => removeCarrier(name)}
                      className="p-2 text-stone-400 hover:text-rose-600 cursor-pointer"
                      title="Smazat přepravce"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                  <label className="text-xs font-semibold text-[#5C5046]">
                    <span className="flex items-center gap-2"><input type="checkbox" checked={(carrier as any).addressEnabled !== false} onChange={e => updateCarrier(name, { addressEnabled: e.target.checked } as any)}/> Aktivní</span> Na adresu
                    <span className="block text-[10px] font-normal text-[#8A7D72] mb-1.5">Cena v Kč</span>
                    {input(carrier.address, n => updateCarrier(name, { address: n }))}
                  </label>
                  <label className="text-xs font-semibold text-[#5C5046]">
                    <span className="flex items-center gap-2"><input type="checkbox" checked={(carrier as any).pickupEnabled !== false} onChange={e => updateCarrier(name, { pickupEnabled: e.target.checked } as any)}/> Aktivní</span> Výdejní místo
                    <span className="block text-[10px] font-normal text-[#8A7D72] mb-1.5">Cena v Kč</span>
                    {input(carrier.pickup_point, n => updateCarrier(name, { pickup_point: n }))}
                  </label>
                  <label className="text-xs font-semibold text-[#5C5046]">
                    <span className="flex items-center gap-2"><input type="checkbox" checked={(carrier as any).boxEnabled !== false} onChange={e => updateCarrier(name, { boxEnabled: e.target.checked } as any)}/> Aktivní</span> Box
                    <span className="block text-[10px] font-normal text-[#8A7D72] mb-1.5">Cena v Kč</span>
                    {input(carrier.box, n => updateCarrier(name, { box: n }))}
                  </label>
                  <label className="text-xs font-semibold text-[#5C5046]"><span className="flex items-center gap-2"><input type="checkbox" checked={(carrier as any).codPickupEnabled !== false} onChange={e => updateCarrier(name, { codPickupEnabled: e.target.checked } as any)}/> Dobírka aktivní</span> Dobírka – výdejní místo / box<span className="block text-[10px] font-normal text-[#8A7D72] mb-1.5">Poplatek v Kč</span>{input(Number((carrier as any).codFeePickup ?? (carrier as any).codFee ?? 0), n => updateCarrier(name, { codFeePickup: n } as any))}</label><label className="text-xs font-semibold text-[#5C5046]"><span className="flex items-center gap-2"><input type="checkbox" checked={(carrier as any).codAddressEnabled !== false} onChange={e => updateCarrier(name, { codAddressEnabled: e.target.checked } as any)}/> Dobírka aktivní</span> Dobírka – na adresu<span className="block text-[10px] font-normal text-[#8A7D72] mb-1.5">Poplatek v Kč</span>{input(Number((carrier as any).codFeeAddress ?? (carrier as any).codFee ?? 0), n => updateCarrier(name, { codFeeAddress: n } as any))}</label>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-[#E3DACF] p-5 bg-[#FAF8F5]">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <div className="font-bold text-[#2D2723]">Osobní odběr</div>
                <div className="text-[11px] text-[#817469]">Bez přepravce</div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#5C5046]">
                <input
                  type="checkbox"
                  checked={shipping.personalPickup.enabled}
                  onChange={e => updateShipping(prev => ({
                    ...prev,
                    personalPickup: { ...prev.personalPickup, enabled: e.target.checked },
                  }))}
                  className="accent-[#8C7355]"
                /> Aktivní
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="text-xs font-semibold text-[#5C5046]">
                Název
                <span className="block text-[10px] font-normal text-[#8A7D72] mb-1.5">Zobrazí se zákazníkovi</span>
                <input
                  required
                  value={shipping.personalPickup.label}
                  onChange={e => updateShipping(prev => ({
                    ...prev,
                    personalPickup: { ...prev.personalPickup, label: e.target.value },
                  }))}
                  className="w-full px-3 py-2.5 bg-white border border-[#E3DACF] rounded-xl text-sm"
                />
              </label>
              <label className="text-xs font-semibold text-[#5C5046]">
                Cena v Kč
                <span className="block text-[10px] font-normal text-[#8A7D72] mb-1.5">Obvykle 0 Kč</span>
                {input(shipping.personalPickup.price, n => updateShipping(prev => ({
                  ...prev,
                  personalPickup: { ...prev.personalPickup, price: n },
                })))}
              </label>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E3DACF] p-5 bg-[#FAF8F5]"><h3 className="font-bold text-lg mb-1">Slovensko – přepravci a ceny (Kč)</h3><p className="text-xs text-[#817469] mb-4">Samostatný ceník pro slovenské objednávky.</p>{Object.entries(shipping.skCarriers || {}).map(([name, carrier]: [string, any]) => <div key={name} className="rounded-xl border border-[#E3DACF] bg-white p-4 mb-3"><div className="flex justify-between items-center mb-3"><b>{name === 'PACKETA_SK' ? 'Packeta / Zásilkovna SK' : name}</b><div className="flex gap-3 items-center"><label className="text-xs"><input type="checkbox" checked={carrier.enabled} onChange={e => updateSkCarrier(name, { enabled: e.target.checked })}/> Aktivní</label><button type="button" onClick={() => removeSkCarrier(name)} className="text-stone-400 hover:text-rose-600"><Trash2 className="w-4 h-4"/></button></div></div><div className="grid sm:grid-cols-3 lg:grid-cols-5 gap-3">{(['address','pickup_point','box'] as const).map(key => { const flag = key === 'address' ? 'addressEnabled' : key === 'pickup_point' ? 'pickupEnabled' : 'boxEnabled'; return <label key={key} className="text-xs"><span className="flex items-center gap-1"><input type="checkbox" checked={carrier[flag] !== false} onChange={e => updateSkCarrier(name, { [flag]: e.target.checked })}/>{key === 'address' ? 'Na adresu' : key === 'pickup_point' ? 'Výdejní místo' : 'Box'} aktivní</span>{input(carrier[key], n => updateSkCarrier(name, { [key]: n }))}</label>; })}<label className="text-xs"><span className="flex items-center gap-1"><input type="checkbox" checked={carrier.codPickupEnabled !== false} onChange={e => updateSkCarrier(name, { codPickupEnabled: e.target.checked })}/> Dobírka aktivní – výdejní místo / box</span>(Kč){input(Number(carrier.codFeePickup ?? carrier.codFee ?? 0), n => updateSkCarrier(name, { codFeePickup: n }))}</label><label className="text-xs"><span className="flex items-center gap-1"><input type="checkbox" checked={carrier.codAddressEnabled !== false} onChange={e => updateSkCarrier(name, { codAddressEnabled: e.target.checked })}/> Dobírka aktivní – na adresu</span>(Kč){input(Number(carrier.codFeeAddress ?? carrier.codFee ?? 0), n => updateSkCarrier(name, { codFeeAddress: n }))}</label></div></div>)}<div className="flex gap-2"><input value={newSkCarrier} onChange={e => setNewSkCarrier(e.target.value)} placeholder="Název přepravce pro SK" className="flex-1 px-3 py-2.5 bg-white border border-[#E3DACF] rounded-xl text-sm"/><button type="button" onClick={addSkCarrier} className="px-4 py-2 bg-[#FAF5EE] border rounded-xl text-xs font-bold"><Plus className="inline w-4 h-4"/> Přidat</button></div></div>
          <div className="rounded-2xl border border-[#E3DACF] p-5 bg-[#FAF8F5]"><h3 className="font-bold text-lg mb-1">Německo – přepravci a ceny (Kč)</h3><p className="text-xs text-[#817469] mb-4">Samostatný ceník pro německé objednávky. DHL je ve výchozím stavu vypnuté – nejprve nastavte ceny a poté přepravce aktivujte.</p>{Object.entries(shipping.deCarriers || {}).map(([name, carrier]: [string, any]) => <div key={name} className="rounded-xl border border-[#E3DACF] bg-white p-4 mb-3"><div className="flex justify-between items-center mb-3"><b>{name === 'DHL_DE' ? 'DHL (Německo)' : name}</b><div className="flex gap-3 items-center"><label className="text-xs"><input type="checkbox" checked={carrier.enabled} onChange={e => updateDeCarrier(name, { enabled: e.target.checked })}/> Aktivní</label><button type="button" onClick={() => removeDeCarrier(name)} className="text-stone-400 hover:text-rose-600"><Trash2 className="w-4 h-4"/></button></div></div><div className="grid sm:grid-cols-3 lg:grid-cols-5 gap-3">{(['address','pickup_point','box'] as const).map(key => { const flag = key === 'address' ? 'addressEnabled' : key === 'pickup_point' ? 'pickupEnabled' : 'boxEnabled'; return <label key={key} className="text-xs"><span className="flex items-center gap-1"><input type="checkbox" checked={carrier[flag] !== false} onChange={e => updateDeCarrier(name, { [flag]: e.target.checked })}/>{key === 'address' ? 'Na adresu' : key === 'pickup_point' ? 'Výdejní místo' : 'Box'} aktivní</span>{input(carrier[key], n => updateDeCarrier(name, { [key]: n }))}</label>; })}<label className="text-xs"><span className="flex items-center gap-1"><input type="checkbox" checked={carrier.codPickupEnabled !== false} onChange={e => updateDeCarrier(name, { codPickupEnabled: e.target.checked })}/> Dobírka aktivní – výdejní místo / box</span>(Kč){input(Number(carrier.codFeePickup ?? carrier.codFee ?? 0), n => updateDeCarrier(name, { codFeePickup: n }))}</label><label className="text-xs"><span className="flex items-center gap-1"><input type="checkbox" checked={carrier.codAddressEnabled !== false} onChange={e => updateDeCarrier(name, { codAddressEnabled: e.target.checked })}/> Dobírka aktivní – na adresu</span>(Kč){input(Number(carrier.codFeeAddress ?? carrier.codFee ?? 0), n => updateDeCarrier(name, { codFeeAddress: n }))}</label></div></div>)}<div className="flex gap-2"><input value={newDeCarrier} onChange={e => setNewDeCarrier(e.target.value)} placeholder="Název přepravce pro DE" className="flex-1 px-3 py-2.5 bg-white border border-[#E3DACF] rounded-xl text-sm"/><button type="button" onClick={addDeCarrier} className="px-4 py-2 bg-[#FAF5EE] border rounded-xl text-xs font-bold"><Plus className="inline w-4 h-4"/> Přidat</button></div></div>
          <div className="pt-2 border-t border-[#EFE7DE]">
            <div className="font-bold text-[#2D2723] mb-3">Přidat dalšího přepravce</div>
            <div className="flex gap-2 max-w-xl">
              <input
                value={newCarrier}
                onChange={e => setNewCarrier(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCarrier();
                  }
                }}
                placeholder="Např. PPL"
                className="flex-1 px-3 py-2.5 bg-[#FAF8F5] border border-[#E3DACF] rounded-xl text-sm"
              />
              <button
                type="button"
                onClick={addCarrier}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#FAF5EE] border border-[#E3DACF] rounded-xl text-xs font-bold text-[#5C4830] cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Přidat
              </button>
            </div>
          </div>
        </div>

        <div className="px-6 sm:px-8 py-4 bg-[#FAF8F5] border-t border-[#EFE7DE] flex items-center gap-2 text-[11px] text-[#7B6E63]">
          <Check className="w-4 h-4 text-emerald-600" /> Nastavení se ukládá do společné konfigurace e-shopu a je dostupné zákazníkům.
        </div>
      </div>
    </section>
  );
};
