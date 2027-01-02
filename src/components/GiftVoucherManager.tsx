import React, { useEffect, useState } from 'react';
import { Gift, Plus, Trash2, Power, RefreshCw, WalletCards, Check, X, Shuffle, Download, Palette, Mail } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Coupon } from '../types';
import { createGiftCardPdf } from '../utils/giftCardPdf';

type Topup = { id: string; code: string; amount: number; email: string; status: string; created_at: string };
const MIN_CREATE = 50;
const MIN_TOPUP = 200;
const money = (n: number) => Number(n || 0).toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const makeCode = () => `LUVIA-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
const designs = [
  ['obsidian', 'Obsidian Gold'], ['champagne', 'Champagne Atelier'], ['ivory', 'Ivory Pearl'], ['emerald', 'Emerald Botanical'],
  ['velvet', 'Burgundy Velvet'], ['rose', 'Rose Champagne'], ['midnight', 'Midnight Luxe'], ['mocha', 'Dark Mocha'],
  ['sage', 'Sage Garden'], ['navy', 'Navy & Champagne'], ['blackwhite', 'Black & Ivory'], ['lavender', 'Lavender Silk'],
];

export const GiftVoucherManager: React.FC = () => {
  const { adminUser, addToast, config } = useApp();
  const [vouchers, setVouchers] = useState<Coupon[]>([]);
  const [topups, setTopups] = useState<Topup[]>([]);
  const [code, setCode] = useState('');
  const [value, setValue] = useState('');
  const [design, setDesign] = useState('obsidian');
  const [paid, setPaid] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState('');
  const [paymentInfo, setPaymentInfo] = useState<{ qrUrl: string; variableSymbol: string; amount: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    if (adminUser?.role !== 'admin') return;
    setLoading(true);
    try {
      const [r, t] = await Promise.all([
        fetch('/api/coupons', { cache: 'no-store' }),
        fetch('/api/coupons?action=topup-requests', { cache: 'no-store' }),
      ]);
      if (!r.ok) throw new Error('Dárkové karty se nepodařilo načíst.');
      const d = await r.json();
      setVouchers(Array.isArray(d) ? d.filter((x: Coupon) => x.note === 'gift-voucher' && x.code !== 'LUVIA-ZQR5-Q7VF') : []);
      if (t.ok) {
        const td = await t.json();
        setTopups(Array.isArray(td) ? td : []);
      }
    } catch (e: any) {
      addToast('error', 'Dárkové karty', e?.message || 'Chyba načítání.');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); const refresh = () => { void load(); }; window.addEventListener('luvia:realtime-change', refresh); return () => window.removeEventListener('luvia:realtime-change', refresh); }, [adminUser]);

  const createPdf = async (cardCode: string, amount: number, security: string) => {
    try {
      await createGiftCardPdf({
        amount,
        cardCode,
        securityCode: security,
        slogan: (config as any).slogan || 'Ručně tvořené dekorace a květinový ateliér v Kroměříži',
        logoText: (config as any).logoText || (config as any).siteName || 'LUVIA DECOR',
        design,
      });
    } catch (e: any) {
      addToast('error', 'PDF dárkové karty', e?.message || 'PDF se nepodařilo vytvořit.');
    }
  };

  const requestPayment = async () => {
    const amount = Number(value);
    const email = recipientEmail.trim().toLowerCase();
    if (!Number.isFinite(amount) || amount < MIN_CREATE) return addToast('error', 'Neplatná částka', `Dárková karta musí mít hodnotu alespoň ${MIN_CREATE} Kč.`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return addToast('error', 'E-mail zákazníka', 'Zadejte platný e-mail příjemce.');
    setBusy('payment');
    try {
      const r = await fetch('/api/coupons?action=admin-payment-request', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, email, adminEmail: adminUser?.email, adminName: adminUser?.name }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || 'Platební výzvu se nepodařilo odeslat.');
      setPaymentInfo({ qrUrl: d.qrUrl, variableSymbol: d.variableSymbol, amount });
      addToast('success', 'Platební údaje odeslány', `E-mail byl odeslán zákazníkovi a v kopii administrátorovi ${adminUser?.email || ''}.`);
    } catch (e: any) {
      addToast('error', 'Platba dárkové karty', e?.message || 'Chyba.');
    } finally { setBusy(null); }
  };

  const create = async () => {
    const c = code.trim().toUpperCase();
    const a = Number(value);
    if (!paid) return addToast('error', 'Nejdříve potvrďte platbu', 'Kartu vytvářejte až po skutečném přijetí platby.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) return addToast('error', 'E-mail zákazníka', 'Zadejte platný e-mail příjemce.');
    if (!c || !Number.isFinite(a) || a < MIN_CREATE) return addToast('error', 'Chybí údaje', `Kód a částka od ${MIN_CREATE} Kč jsou povinné.`);
    setBusy('create');
    try {
      const r = await fetch('/api/coupons', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: c, type: 'fixed', value: a, active: true, note: 'gift-voucher', categoryIds: [] }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || 'Dárkovou kartu se nepodařilo vytvořit.');
      await createPdf(d.code || c, a, d.securityCode || '');
      try {
        const mail = await fetch('/api/coupons?action=send-gift-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: d.code || c, email: recipientEmail.trim(), adminEmail: adminUser?.email, adminName: adminUser?.name }) });
        const mailData = await mail.json().catch(() => null);
        if (!mail.ok) throw new Error(mailData?.error || 'E-mail se nepodařilo odeslat.');
        addToast('success', 'Karta vytvořena a potvrzení odesláno', `Karta ${c} · ${money(a)} Kč · kopie administrátorovi ${adminUser?.email || ''}`);
      } catch (mailError: any) {
        addToast('error', 'Karta vytvořena, e-mail neodeslán', mailError?.message || 'Zkontrolujte nastavení e-mailu.');
      }
      setCode(''); setValue(''); setPaid(false); setRecipientEmail(''); setPaymentInfo(null);
      await load();
    } catch (e: any) {
      addToast('error', 'Dárková karta', e?.message || 'Chyba.');
    } finally { setBusy(null); }
  };

  const downloadExistingPdf = async (v: Coupon) => {
    try {
      const r = await fetch(`/api/gift-card?action=secret&code=${encodeURIComponent(v.code)}`, { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok || !d?.securityCode) throw new Error('Bezpečnostní kód karty se nepodařilo načíst.');
      await createGiftCardPdf({
        amount: Number(v.remainingValue ?? v.value), cardCode: v.code, securityCode: d.securityCode,
        slogan: (config as any).slogan || 'Ručně tvořené dekorace a květinový ateliér v Kroměříži',
        logoText: (config as any).logoText || (config as any).siteName || 'LUVIA DECOR', design,
      });
      addToast('success', 'PDF vytvořeno', v.code);
    } catch (e: any) {
      addToast('error', 'PDF', e?.message || 'Chyba.');
    }
  };

  const sendGiftEmail = async (v: Coupon) => {
    const to = window.prompt(`E-mail příjemce pro ${v.code}:`);
    if (to === null) return;
    if (!to.trim()) return addToast('error', 'E-mail', 'E-mail příjemce je povinný.');
    setBusy(v.id);
    try {
      const r = await fetch('/api/coupons?action=send-gift-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: v.code, email: to.trim() }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || 'E-mail se nepodařilo odeslat.');
      addToast('success', 'Dárková karta odeslána', to.trim());
    } catch (e: any) { addToast('error', 'Odeslání e-mailu', e?.message || 'Chyba.'); } finally { setBusy(null); }
  };

  const sendTopupEmail = async (t: Topup) => {
    setBusy(t.id);
    try {
      const r = await fetch('/api/coupons?action=send-topup-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.id }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || 'E-mail se nepodařilo odeslat.');
      addToast('success', 'E-mail o dobití odeslán', t.email);
    } catch (e: any) { addToast('error', 'Odeslání e-mailu', e?.message || 'Chyba.'); } finally { setBusy(null); }
  };

  const recharge = async (v: Coupon) => {
    const raw = window.prompt(`Kolik Kč chcete připsat na ${v.code}? Minimum je ${MIN_TOPUP} Kč.`);
    if (raw === null) return;
    const a = Number(raw);
    if (!Number.isFinite(a) || a < MIN_TOPUP) return addToast('error', 'Neplatná částka', `Dobití musí být alespoň ${MIN_TOPUP} Kč.`);
    setBusy(v.id);
    try {
      const r = await fetch('/api/coupons?action=admin-adjust-balance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: v.id, delta: a }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || 'Dobití se nepodařilo.');
      await load();
      addToast('success', 'Karta dobita', `${v.code} + ${money(a)} Kč`);
    } catch (e: any) { addToast('error', 'Dobití', e?.message || 'Chyba.'); }
    finally { setBusy(null); }
  };

  const toggle = async (v: Coupon) => {
    setBusy(v.id);
    try {
      const r = await fetch('/api/coupons?action=admin-set-active', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: v.id, active: !v.active }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || 'Stav se nepodařilo změnit.');
      setVouchers(p => p.map(x => x.id === v.id ? { ...x, ...d } : x));
      addToast('success', 'Stav změněn', d.active ? 'Karta je aktivní.' : 'Karta je neaktivní.');
    } catch (e: any) { addToast('error', 'Stav karty', e?.message || 'Chyba.'); }
    finally { setBusy(null); }
  };

  const remove = async (v: Coupon) => {
    if (!confirm(`Opravdu smazat kartu ${v.code}?`)) return;
    setBusy(v.id);
    try {
      const r = await fetch(`/api/coupons?id=${encodeURIComponent(v.id)}`, { method: 'DELETE' });
      if (!r.ok) throw new Error('Kartu se nepodařilo smazat.');
      setVouchers(p => p.filter(x => x.id !== v.id));
    } catch (e: any) { addToast('error', 'Dárková karta', e?.message || 'Chyba.'); }
    finally { setBusy(null); }
  };

  const confirmTopup = async (t: Topup) => {
    setBusy(t.id);
    try {
      const r = await fetch('/api/coupons?action=confirm-topup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.id }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || 'Dobití se nepodařilo potvrdit.');
      await load();
      addToast('success', 'Dobití potvrzeno', `${t.code} + ${money(t.amount)} Kč`);
    } catch (e: any) { addToast('error', 'Dobití', e?.message || 'Chyba.'); }
    finally { setBusy(null); }
  };

  const cancelTopup = async (t: Topup) => {
    setBusy(t.id);
    try {
      const r = await fetch('/api/coupons?action=cancel-topup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.id }),
      });
      if (!r.ok) throw new Error('Žádost se nepodařilo zrušit.');
      await load();
    } catch (e: any) { addToast('error', 'Dobití', e?.message || 'Chyba.'); }
    finally { setBusy(null); }
  };

  if (adminUser?.role !== 'admin') return null;

  return <section data-gift-voucher-manager="true" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-8 pointer-events-auto">
    <div className="bg-white rounded-3xl p-6 sm:p-8 border border-[#E8DFC8] shadow-sm space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3"><div className="w-11 h-11 rounded-2xl bg-[#FAF3E8] flex items-center justify-center text-[#8C7355]"><Gift className="w-5 h-5" /></div><div><h2 className="font-editorial text-2xl font-bold text-[#2D2723]">Dárkové karty</h2><p className="text-xs text-[#7B6E63]">Luxusní PDF, česká diakritika, zůstatky, dobíjení a stav karty.</p></div></div>
        <button type="button" onClick={load} className="px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-2"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />Obnovit</button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-6 gap-3 p-5 rounded-2xl bg-[#FAF6F0] border border-[#E3DACF]">
        <div><label className="block text-[11px] font-semibold mb-1">Kód karty *</label><div className="flex gap-2"><input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="LUVIA-AB12-CD34" className="min-w-0 flex-1 px-3 py-2.5 bg-white border border-[#E3DACF] rounded-xl text-xs font-bold" /><button type="button" onClick={() => setCode(makeCode())} className="px-3 rounded-xl border bg-white"><Shuffle className="w-4 h-4" /></button></div></div>
        <div><label className="block text-[11px] font-semibold mb-1">Částka *</label><input type="number" min="50" step="0.01" value={value} onChange={e => setValue(e.target.value)} placeholder="500" className="w-full px-3 py-2.5 bg-white border border-[#E3DACF] rounded-xl text-xs" /></div>
        <div><label className="block text-[11px] font-semibold mb-1">E-mail zákazníka *</label><input type="email" value={recipientEmail} onChange={e => setRecipientEmail(e.target.value)} placeholder="zakaznik@email.cz" className="w-full px-3 py-2.5 bg-white border border-[#E3DACF] rounded-xl text-xs" /></div>
        <div><label className="block text-[11px] font-semibold mb-1"><Palette className="w-3 h-3 inline mr-1" />Vzhled</label><select value={design} onChange={e => setDesign(e.target.value)} className="w-full px-3 py-2.5 bg-white border border-[#E3DACF] rounded-xl text-xs font-semibold">{designs.map(d => <option key={d[0]} value={d[0]}>{d[1]}</option>)}</select></div>
        <label className="flex items-center gap-2 text-[11px] font-semibold self-end pb-2"><input type="checkbox" checked={paid} onChange={e => setPaid(e.target.checked)} />Platba přijata / ověřena v administraci</label>
        <button type="button" disabled={busy === 'payment' || busy === 'create'} onClick={requestPayment} className="self-end px-4 py-2.5 rounded-xl border border-[#8C7355] text-[#5C4830] text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-40"><WalletCards className="w-4 h-4" />{busy === 'payment' ? 'Odesílám…' : 'Zaplatit přes administraci'}</button>
        <button type="button" disabled={busy === 'create' || !paid} onClick={create} className="self-end px-4 py-2.5 rounded-xl bg-[#2D2723] text-white text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-40"><Plus className="w-4 h-4" />Potvrdit platbu a vytvořit kartu + PDF</button>
      </div>

      {paymentInfo && <div className="p-5 rounded-2xl border border-[#D8C6A8] bg-[#FAF6F0] flex flex-col sm:flex-row items-center gap-5">
        <img src={paymentInfo.qrUrl} alt="QR platba dárkové karty" className="w-44 h-44 rounded-xl border bg-white p-2" />
        <div className="text-sm space-y-2"><h3 className="font-bold text-[#2D2723]">Platební výzva odeslána zákazníkovi</h3><p>Částka: <strong>{money(paymentInfo.amount)} Kč</strong></p><p>Variabilní symbol: <strong>{paymentInfo.variableSymbol}</strong></p><p className="text-xs text-[#7B6E63]">QR kód a platební údaje byly odeslány na e-mail zákazníka. Po připsání platby označte platbu jako přijatou a vytvořte kartu.</p><button type="button" onClick={() => setPaid(true)} className="px-4 py-2 rounded-xl bg-[#2D2723] text-white text-xs font-bold">Platba přijata – pokračovat k vytvoření karty</button></div>
      </div>}
      {vouchers.length > 0 && <div className="space-y-3">{vouchers.map(v => <div key={v.id} className="p-4 rounded-2xl border border-[#E8DFC8] bg-[#FAFAF8]"><div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><b className="text-sm">{v.code}</b><span className={`text-[10px] px-2 py-1 rounded-full font-bold ${v.active ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'}`}>{v.active ? 'Aktivní' : 'Neaktivní'}</span></div><p className="text-[11px] text-stone-500 mt-1">Původně {money(Number(v.originalValue ?? v.value))} Kč · <strong className="text-[#8C7355]">Zůstatek {money(Number(v.remainingValue ?? v.value))} Kč</strong></p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={() => downloadExistingPdf(v)} className="px-3 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1"><Download className="w-3.5 h-3.5" />PDF</button><button type="button" disabled={busy === v.id} onClick={() => sendGiftEmail(v)} className="px-3 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1"><Mail className="w-3.5 h-3.5" />Odeslat e-mailem</button><button type="button" disabled={busy === v.id} onClick={() => recharge(v)} className="px-3 py-1.5 rounded-lg border text-[11px] font-semibold"><WalletCards className="w-3.5 h-3.5 inline mr-1" />Dobít...</button><button type="button" disabled={busy === v.id} onClick={() => toggle(v)} className="px-3 py-1.5 rounded-lg border text-[11px] font-semibold"><Power className="w-3.5 h-3.5 inline mr-1" />{v.active ? 'Deaktivovat' : 'Aktivovat'}</button><button type="button" disabled={busy === v.id} onClick={() => remove(v)} className="px-3 py-1.5 rounded-lg border border-red-200 text-red-600 text-[11px] font-semibold"><Trash2 className="w-3.5 h-3.5 inline mr-1" />Smazat</button></div></div></div>)}</div>}

      <div className="pt-2 relative z-20 pointer-events-auto"><div className="flex items-center justify-between gap-3"><h3 className="text-sm font-bold text-[#2D2723]">Čekající žádosti o dobití</h3><button type="button" onClick={load} disabled={loading} className="relative z-30 pointer-events-auto px-3 py-1.5 rounded-lg border text-[11px] font-bold disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 inline mr-1 ${loading ? 'animate-spin' : ''}`} />Načíst žádosti</button></div>{topups.length === 0 ? <p className="text-xs text-stone-500 mt-2">Žádné čekající žádosti.</p> : <div className="mt-3 space-y-2">{topups.map(t => <div key={t.id} className="relative z-20 p-3 rounded-xl border flex items-center justify-between gap-3 pointer-events-auto"><div><b className="text-xs">{t.code}</b><span className="text-xs text-stone-500 ml-2">{money(t.amount)} Kč · {t.email}</span></div><div className="flex gap-2"><button type="button" title={t.status !== 'confirmed' ? 'E-mail lze odeslat až po potvrzení dobití.' : 'Odeslat potvrzení e-mailem'} disabled={busy === t.id || t.status !== 'confirmed'} onClick={() => sendTopupEmail(t)} className="relative z-30 pointer-events-auto px-3 py-1.5 rounded-lg bg-[#2D2723] text-white text-[11px] font-bold disabled:opacity-40"><Mail className="w-3.5 h-3.5 inline mr-1" />Odeslat e-mail</button><button type="button" disabled={busy === t.id || t.status !== 'pending'} onClick={() => confirmTopup(t)} className="relative z-30 pointer-events-auto px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold disabled:opacity-40"><Check className="w-3.5 h-3.5 inline mr-1" />Potvrdit</button><button type="button" disabled={busy === t.id || t.status !== 'pending'} onClick={() => cancelTopup(t) } className="relative z-30 pointer-events-auto px-3 py-1.5 rounded-lg bg-stone-100 text-stone-700 text-[11px] font-bold disabled:opacity-40"><X className="w-3.5 h-3.5 inline mr-1" />Zrušit</button></div></div>)}</div>}</div>
    </div>
  </section>;
};
