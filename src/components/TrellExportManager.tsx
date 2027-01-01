import React, { useMemo, useState } from 'react';
import { Download, RefreshCw, FileSpreadsheet, AlertTriangle, Package, Upload, CheckCircle2, Save, Search, Link2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Product } from '../types';

type TrellItem = {
  category: string;
  name: string;
  quantity: number;
  price: number;
  warehouseId: number;
  code: string;
};

const xmlEscape = (value: unknown) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const csvCell = (value: unknown) => '"' + String(value ?? '').replace(/"/g, '""') + '"';

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function getCategoryName(product: Product, categories: { id: string; name: string }[]) {
  return categories.find(category => category.id === product.category)?.name || product.category || 'Bez kategorie';
}


function parseTrellCsv(text: string): TrellItem[] {
  const sample = text.slice(0, 4000);
  const delimiter = (sample.match(/;/g) || []).length >= (sample.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.length === 0) quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(v => v.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (quoted) throw new Error('CSV obsahuje neuzavřenou uvozovku.');
  row.push(cell); if (row.some(v => v.trim())) rows.push(row);
  if (rows.length < 2) throw new Error('CSV neobsahuje žádné datové řádky.');
  const norm = (v: string) => v.trim().toLocaleLowerCase('cs').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const headers = rows[0].map(norm);
  const col = (...names: string[]) => headers.findIndex(h => names.includes(h));
  const codeCol = col('kodproduktu','kodkarty','kod','sku','itemcode','productcode');
  const nameCol = col('nazev','nazevproduktu','nazevkarty','itemname','productname');
  const qtyCol = col('mnozstvi','skladem','pocetks','itemkusu','quantity','stockquantity');
  const priceCol = col('cenaczk','cena','itemprice','price');
  const warehouseCol = col('idskladu','sklad','itemsklad','warehouseid');
  const categoryCol = col('kategorie','category');
  if (codeCol < 0 || nameCol < 0 || qtyCol < 0) throw new Error('CSV musí obsahovat sloupce Kód, Název a Množství/Skladem.');
  const number = (raw: string, label: string) => { const n = Number(raw.trim().replace(/\s/g, '').replace(',', '.')); if (!Number.isFinite(n) || n < 0) throw new Error('Neplatné ' + label + ': ' + raw); return n; };
  const items = rows.slice(1).map((r, i) => {
    const get = (c: number) => c < 0 ? '' : String(r[c] ?? '').trim();
    const code = get(codeCol), name = get(nameCol), warehouse = get(warehouseCol) ? Number(get(warehouseCol)) : 1;
    if (!code || !name || !Number.isInteger(warehouse) || warehouse < 1) throw new Error('Neplatný kód, název nebo sklad na řádku ' + (i + 2));
    return { code, name, quantity: number(get(qtyCol), 'množství na řádku ' + (i + 2)), price: priceCol < 0 || !get(priceCol) ? 0 : number(get(priceCol), 'cena'), warehouseId: warehouse, category: get(categoryCol) || 'Bez kategorie' };
  });
  const seen = new Set<string>();
  for (const item of items) { if (seen.has(item.code)) throw new Error('CSV obsahuje duplicitní kód: ' + item.code); seen.add(item.code); }
  return items;
}

function parseTrellXml(xml: string): TrellItem[] {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.querySelector('parsererror')) throw new Error('Soubor XML není platný.');
  if (document.documentElement.tagName.toLowerCase() !== 'sortiment') throw new Error('XML nemá očekávaný kořenový element <sortiment>.');
  const items: TrellItem[] = [];
  document.querySelectorAll('kategorie').forEach(categoryNode => {
    const category = categoryNode.querySelector(':scope > kategorie_desc')?.textContent?.trim() || 'Bez kategorie';
    categoryNode.querySelectorAll(':scope > item').forEach(itemNode => {
      const read = (tag: string) => itemNode.querySelector(':scope > ' + tag)?.textContent?.trim() || '';
      const quantity = Number(read('item_kusu').replace(',', '.'));
      const price = Number(read('item_price').replace(/\s/g, '').replace(',', '.'));
      const warehouseId = Number(read('item_sklad'));
      const name = read('item_name');
      const code = read('item_code');
      if (!name || !code || !read('item_kusu') || !read('item_price') || !Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(price) || price < 0 || !Number.isInteger(warehouseId) || warehouseId < 1) {
        throw new Error('XML obsahuje položku s chybějícím nebo neplatným názvem, kódem, množstvím, cenou či skladem.');
      }
      items.push({ category, name, quantity, price, warehouseId, code });
    });
  });
  if (!items.length) throw new Error('V XML nebyly nalezeny žádné skladové položky.');
  const codes = new Set<string>();
  for (const item of items) {
    if (codes.has(item.code)) throw new Error('XML obsahuje duplicitní kód skladové karty: ' + item.code);
    codes.add(item.code);
  }
  return items;
}

export const TrellExportManager: React.FC = () => {
  const { products, categories, updateProductItem } = useApp();
  const [includeHidden, setIncludeHidden] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [importItems, setImportItems] = useState<TrellItem[]>([]);
  const [importFilename, setImportFilename] = useState('');
  const [importing, setImporting] = useState(false);
  const [includePrices, setIncludePrices] = useState(false);
  const [skuMapping, setSkuMapping] = useState<Record<string, string>>({});
  const [mappingSearch, setMappingSearch] = useState('');
  const [savingMappings, setSavingMappings] = useState(false);
  const [includeStock, setIncludeStock] = useState(true);

  const exportProducts = useMemo(
    () => products.filter(product => includeHidden || !product.hiddenFromCatalog),
    [products, includeHidden]
  );

  const buildTrellXml = () => {
    const grouped = new Map<string, Product[]>();
    for (const product of exportProducts) {
      if (product.stockQuantity === undefined || product.stockQuantity === null || !Number.isFinite(Number(product.stockQuantity))) throw new Error('Produkt „' + product.title + '“ nemá vyplněné skladové množství.');
      const category = getCategoryName(product, categories);
      grouped.set(category, [...(grouped.get(category) || []), product]);
    }
    const categoryXml = [...grouped.entries()].map(([category, items]) => `  <kategorie>
    <kategorie_desc>${xmlEscape(category)}</kategorie_desc>
${items.map(product => `    <item>
      <item_name>${xmlEscape(product.title)}</item_name>
      <item_kusu>${Math.max(0, Math.floor(Number(product.stockQuantity)))}</item_kusu>
      <item_price>${Number(product.saleOriginalPrice ?? product.price ?? 0).toFixed(2).replace('.', ',')}</item_price>
      <item_sklad>${Math.max(1, Math.floor(Number(product.warehouseId) || 1))}</item_sklad>
      <item_code>${xmlEscape(product.sku || product.id)}</item_code>
    </item>`).join('\n')}
  </kategorie>`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<sortiment>\n${categoryXml}\n</sortiment>\n`;
  };

  const buildCsv = () => {
    const headers = ['Kód produktu', 'Název', 'Kategorie', 'Cena CZK', 'Skladem', 'Množství', 'ID skladu', 'Krátký popis', 'Popis', 'Rozměry', 'Materiál'];
    const rows = exportProducts.map(product => [
      product.sku || product.id,
      product.title,
      getCategoryName(product, categories),
      Number(product.saleOriginalPrice ?? product.price ?? 0).toFixed(2),
      product.inStock ? 'Ano' : 'Ne',
      product.stockQuantity ?? '',
      product.warehouseId ?? 1,
      product.shortDescription || '',
      product.description || '',
      product.dimensions || '',
      product.materials || '',
    ]);
    return '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(';')).join('\r\n');
  };

  const loadImportFile = async (file?: File) => {
    setError('');
    setNotice('');
    setImportItems([]);
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      let xml = '';
      try { xml = new TextDecoder('iso-8859-2').decode(buffer); }
      catch { xml = new TextDecoder('windows-1250').decode(buffer); }
      const parsed = parseTrellXml(xml);
      setImportItems(parsed);
      setImportFilename(file.name);
      const initial: Record<string, string> = {};
      for (const item of parsed) {
        const exact = products.filter(product => product.sku === item.code);
        if (exact.length === 1) initial[item.code] = exact[0].id;
      }
      setSkuMapping(initial);
      setNotice('Načteno ' + parsed.length + ' skladových karet. Produkty se párují výhradně podle SKU/kódu; chybějící shody vyberte ručně.');
    } catch (e: any) {
      setError(e?.message || 'Soubor se nepodařilo načíst.');
    }
  };

  const applyImport = async () => {
    setError('');
    setNotice('');
    setImporting(true);
    let updated = 0;
    let unmatched = 0;
    let ambiguous = 0;
    const failures: string[] = [];
    try {
      for (const item of importItems) {
        const selectedId = skuMapping[item.code];
        const matches = selectedId ? products.filter(product => product.id === selectedId) : products.filter(product => product.sku === item.code);
        const match = matches.length === 1 ? matches[0] : undefined;
        if (matches.length > 1) { ambiguous++; continue; }
        if (!match) { unmatched++; continue; }
        const updates: Partial<Product> = {
          ...(includeStock ? { stockQuantity: item.quantity, warehouseId: item.warehouseId, inStock: item.quantity > 0 } : {}),
          ...(includePrices ? { price: item.price } : {}),
        };
        try {
          if(includeStock){(updates as any).stockReason='Import TRELL';(updates as any).stockSource='trell_import';}
          await updateProductItem(match.id, updates);
          updated++;
        } catch (e: any) {
          failures.push(item.code + ': ' + (e?.message || 'chyba zápisu'));
        }
      }
      setNotice(`Import dokončen: aktualizováno ${updated} spárovaných produktů; ${unmatched} položek z TRELLu nebylo spárováno; ${ambiguous} nejednoznačných; chyby zápisu ${failures.length}. Produkty e-shopu, které v importovaném TRELL souboru nejsou, zůstaly beze změny. Nic se nemaže ani nenastavuje na nulu.`);
      if (failures.length || unmatched || ambiguous) setError('Část importu nebyla bezpečně provedena. Opravte párování nebo chyby a import zopakujte.');
      else { setImportItems([]); setImportFilename(''); setSkuMapping({}); }
    } finally {
      setImporting(false);
    }
  };


  const saveSkuMappings = async () => {
    setError('');
    setNotice('');
    const selected = importItems.filter(item => Boolean(skuMapping[item.code]));
    if (!selected.length) {
      setError('Nejprve vyberte produkty, ke kterým chcete přiřadit skladové kódy.');
      return;
    }
    const selectedProductIds = selected.map(item => skuMapping[item.code]);
    if (new Set(selectedProductIds).size !== selectedProductIds.length) {
      setError('Jeden produkt je přiřazen k více skladovým kartám. Každý produkt může mít pouze jeden skladový kód.');
      return;
    }
    const conflicts = selected.filter(item => {
      const product = products.find(p => p.id === skuMapping[item.code]);
      const skuOwner = products.find(p => p.sku === item.code && p.id !== skuMapping[item.code]);
      return !product || (product.sku && product.sku !== item.code) || Boolean(skuOwner);
    });
    if (conflicts.length) {
      setError('Některé vybrané produkty již mají jiné SKU nebo už neexistují. Konfliktní kódy: ' + conflicts.map(x => x.code).join(', '));
      return;
    }
    setSavingMappings(true);
    let saved = 0;
    const failures: string[] = [];
    try {
      for (const item of selected) {
        try {
          await updateProductItem(skuMapping[item.code], { sku: item.code });
          saved++;
        } catch (e: any) {
          failures.push(item.code + ': ' + (e?.message || 'chyba zápisu'));
        }
      }
      setNotice(`Uloženo ${saved} SKU párování. Skladové množství ani ceny se při tomto kroku nezměnily.`);
      if (failures.length) setError('Chyby uložení: ' + failures.slice(0, 10).join(' | '));
    } finally {
      setSavingMappings(false);
    }
  };

  const mappingCounts = {
    total: importItems.length,
    selected: importItems.filter(item => Boolean(skuMapping[item.code])).length,
    already: importItems.filter(item => products.some(p => p.sku === item.code)).length,
  };
  const visibleImportItems = importItems.filter(item => {
    const q = mappingSearch.trim().toLocaleLowerCase('cs');
    if (!q) return true;
    return item.code.toLocaleLowerCase('cs').includes(q) || item.name.toLocaleLowerCase('cs').includes(q);
  });

  const missingQuantities = exportProducts.filter(product => product.stockQuantity === undefined || product.stockQuantity === null || !Number.isFinite(Number(product.stockQuantity))).length;

  return <section className="mx-auto max-w-5xl space-y-6">
    <div className="rounded-3xl bg-[#2D2723] p-6 sm:p-8 text-white">
      <div className="flex items-center gap-3"><Package className="h-7 w-7 text-[#ead8bf]" /><div><p className="text-xs uppercase tracking-[.2em] text-[#d9c4a8]">Propojení skladů</p><h2 className="text-2xl font-bold">TRELL – sklad a katalog</h2></div></div>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-white/75">Přenos produktů mezi Luvia Decor a TRELL bez fotografií. Párování probíhá výhradně podle kódu/SKU. Chybějící SKU přiřadíte ručně výběrem konkrétního produktu. Samotné přiřazení SKU nemění sklad ani ceny.</p>
    </div>

    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-5">
        <div className="flex items-center gap-2 text-[#2D2723]"><FileSpreadsheet className="h-5 w-5" /><h3 className="font-bold">Export Luvia Decor → TRELL</h3></div>
        <p className="mt-2 text-sm text-[#75685d]">XML podle struktury dodaného souboru TRELL a rozšířený CSV s popisy, rozměry a materiálem.</p>
        <button type="button" onClick={() => { try { downloadFile('Luvia-Decor-TRELL.xml', buildTrellXml(), 'application/xml;charset=utf-8'); setError(''); setNotice('XML export byl připraven.'); } catch (e: any) { setError(e?.message || 'XML export se nepodařil.'); } }} className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D2723] px-4 py-3 text-sm font-bold text-white hover:bg-[#493d34]"><Download className="h-4 w-4" /> Stáhnout TRELL XML</button>
        <button type="button" onClick={() => downloadFile('Luvia-Decor-TRELL.csv', buildCsv(), 'text/csv;charset=utf-8')} className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#cbbba9] px-4 py-3 text-sm font-bold text-[#2D2723] hover:bg-[#f7f3ee]"><Download className="h-4 w-4" /> Stáhnout rozšířený CSV</button>
      </div>
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-5">
        <div className="flex items-center gap-2 text-[#2D2723]"><Upload className="h-5 w-5" /><h3 className="font-bold">Import TRELL → Luvia Decor</h3></div>
        <p className="mt-2 text-sm text-[#75685d]">Nahrajte skladové karty z TRELLu ve formátu XML nebo CSV. Aktualizují se pouze produkty, které v importu skutečně jsou a jsou spárované. Všechny ostatní produkty e-shopu zůstanou beze změny – nesmažou se, jejich sklad ani ceny se neupraví a nic se nenastaví na nulu. Import zachovává kódy jako text, kontroluje duplicity a předvyplní pouze přesné shody SKU.</p>
        <label className="mt-4 block text-sm font-semibold text-[#51463e]">Soubor TRELL XML nebo CSV
          <input type="file" accept=".xml,.csv,text/xml,application/xml,text/csv" onChange={event => void loadImportFile(event.target.files?.[0])} className="mt-2 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-[#f0e9e1] file:px-3 file:py-2 file:font-semibold" />
        </label>
        <div className="mt-4 space-y-2 text-sm text-[#51463e]">
          <label className="flex items-center gap-2"><input type="checkbox" checked={includeStock} onChange={event => setIncludeStock(event.target.checked)} /> Při následném importu aktualizovat skladové množství a ID skladu</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={includePrices} onChange={event => setIncludePrices(event.target.checked)} /> Při následném importu aktualizovat prodejní ceny</label>
        </div>
        {importItems.length > 0 && <div className="mt-4 rounded-2xl border border-[#e6ddd2] bg-[#fffdfa] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="font-bold text-[#2D2723]">Párování skladových karet</p><p className="text-xs text-[#75685d]">Vybráno {mappingCounts.selected} z {mappingCounts.total}; již přiřazeno {mappingCounts.already}. Žádné automatické párování podle názvu.</p></div>
            <span className="rounded-full bg-[#f0e9e1] px-3 py-1 text-xs font-bold text-[#51463e]">{mappingCounts.selected}/{mappingCounts.total}</span>
          </div>
          <div className="relative mt-3"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a7b6e]" /><input value={mappingSearch} onChange={event => setMappingSearch(event.target.value)} placeholder="Hledat kód nebo název skladové karty…" className="w-full rounded-xl border border-[#d9cbbd] bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-[#8C7355]" /></div>
          <div className="mt-3 max-h-[460px] space-y-2 overflow-y-auto pr-1">
            {visibleImportItems.map(item => {
              const selectedProduct = products.find(product => product.id === skuMapping[item.code]);
              const alreadyMatched = products.some(product => product.sku === item.code);
              return <div key={item.code} className="grid gap-2 rounded-xl border border-[#eee5dc] bg-white p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center">
                <div className="min-w-0"><div className="flex items-center gap-2"><code className="rounded bg-[#f3eee8] px-2 py-1 text-xs font-bold">{item.code}</code>{alreadyMatched && <span className="text-[10px] font-bold text-emerald-700">SKU přiřazeno</span>}</div><p className="mt-1 truncate text-sm font-semibold text-[#2D2723]">{item.name}</p><p className="text-xs text-[#8a7b6e]">TRELL: {item.quantity} ks · sklad {item.warehouseId}</p></div>
                <select value={skuMapping[item.code] || ''} onChange={event => setSkuMapping(prev => ({ ...prev, [item.code]: event.target.value }))} className="w-full min-w-0 rounded-lg border border-[#d9cbbd] bg-white px-3 py-2.5 text-sm text-[#2D2723]">
                  <option value="">— Vyberte produkt Luvia Decor —</option>
                  {products.map(product => <option key={product.id} value={product.id}>{product.title}{product.sku ? ' · SKU ' + product.sku : ''}</option>)}
                </select>
                {selectedProduct && <p className="sm:col-span-2 text-xs text-emerald-800"><Link2 className="mr-1 inline h-3 w-3" />Přiřazeno k: {selectedProduct.title}</p>}
              </div>;
            })}
            {!visibleImportItems.length && <p className="py-5 text-center text-sm text-[#8a7b6e]">Žádná skladová karta neodpovídá hledání.</p>}
          </div>
          <button disabled={savingMappings || !mappingCounts.selected} type="button" onClick={() => void saveSkuMappings()} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D2723] px-4 py-3 text-sm font-bold text-white disabled:opacity-50"><Save className="h-4 w-4" />{savingMappings ? 'Ukládám SKU…' : 'Uložit vybraná SKU párování'}</button>
          <p className="mt-2 text-[11px] leading-5 text-[#75685d]">Tlačítko uloží pouze skladové kódy do produktů. Ceny a množství se nezmění. Stejný produkt nelze přiřadit dvěma skladovým kartám.</p>
        </div>}
        {importItems.length > 0 && <div className="mt-4 rounded-xl bg-[#f7f3ee] p-3 text-sm"><strong>{importFilename}</strong><p className="mt-1">{importItems.length} karet připraveno k párování.</p><p className="text-xs text-[#75685d]">První položky: {importItems.slice(0, 3).map(item => item.code + ' – ' + item.name).join('; ')}</p><button disabled={importing || (!includeStock && !includePrices)} type="button" onClick={() => void applyImport()} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D2723] px-4 py-3 font-bold text-white disabled:opacity-50"><CheckCircle2 className="h-4 w-4" /> {importing ? 'Probíhá import…' : 'Importovat změny do e-shopu'}</button></div>}
      </div>
    </div>

    <label className="flex items-center gap-3 rounded-xl border border-[#e6ddd2] bg-white p-4 text-sm text-[#51463e]"><input type="checkbox" checked={includeHidden} onChange={event => setIncludeHidden(event.target.checked)} className="h-4 w-4 accent-[#2D2723]" /> Zahrnout i produkty skryté v katalogu</label>
    {missingQuantities > 0 && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><div className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" /> Chybí skladové množství</div><p className="mt-2 leading-6">{missingQuantities} produktů nemá v Luvia Decor zatím vyplněné přesné množství. CSV ponechá hodnotu prázdnou; XML export je z bezpečnostních důvodů zablokován, aby nedošlo k přepsání skutečného skladu nulou. Před ostrým přenosem doplňte množství, aby se v TRELLu nepřepsal skutečný stav skladu nulou.</p></div>}
    <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950"><div className="font-bold">Mapování polí podle dodaného TRELL XML</div><p className="mt-2 leading-6">Ukázkový soubor obsahuje 77 skladových karet ve 4 kategoriích. Pole item_kusu je použito jako množství kusů a item_sklad jako ID skladu (v souboru jsou sklady 1 a 2). Kód karty se ukládá do sku. Při exportu se bez vyplněného množství použije 0 a bez ID skladu 1.</p></div>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</div>}
    {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</div>}
    <div className="flex items-center gap-2 text-xs text-[#8a7b6e]"><RefreshCw className="h-3.5 w-3.5" /> Připraveno {exportProducts.length} produktů z {products.length} celkem.</div>
  </section>;
};
