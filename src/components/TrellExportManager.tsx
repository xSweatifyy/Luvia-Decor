import React, { useMemo, useState } from 'react';
import { Download, RefreshCw, FileSpreadsheet, AlertTriangle, Package, Upload, CheckCircle2 } from 'lucide-react';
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

function normalizeName(value: string) {
  return value.trim().toLocaleLowerCase('cs').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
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
      if (!name || !code || !Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(price) || price < 0 || !Number.isInteger(warehouseId) || warehouseId < 1) {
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
  const [includePrices, setIncludePrices] = useState(true);
  const [includeStock, setIncludeStock] = useState(true);

  const exportProducts = useMemo(
    () => products.filter(product => includeHidden || !product.hiddenFromCatalog),
    [products, includeHidden]
  );

  const buildTrellXml = () => {
    const grouped = new Map<string, Product[]>();
    for (const product of exportProducts) {
      const category = getCategoryName(product, categories);
      grouped.set(category, [...(grouped.get(category) || []), product]);
    }
    const categoryXml = [...grouped.entries()].map(([category, items]) => `  <kategorie>
    <kategorie_desc>${xmlEscape(category)}</kategorie_desc>
${items.map(product => `    <item>
      <item_name>${xmlEscape(product.title)}</item_name>
      <item_kusu>${Math.max(0, Math.floor(Number(product.stockQuantity) || 0))}</item_kusu>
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
      setNotice('Načteno ' + parsed.length + ' skladových karet. Před importem zkontrolujte párování podle kódu nebo názvu.');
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
        let match = products.find(product => product.sku === item.code || product.id === item.code);
        if (!match) {
          const sameName = products.filter(product => normalizeName(product.title) === normalizeName(item.name));
          if (sameName.length === 1) match = sameName[0];
          else if (sameName.length > 1) { ambiguous++; continue; }
        }
        if (!match) { unmatched++; continue; }
        const updates: Partial<Product> = {
          sku: item.code,
          ...(includeStock ? { stockQuantity: item.quantity, warehouseId: item.warehouseId, inStock: item.quantity > 0 } : {}),
          ...(includePrices ? { price: item.price } : {}),
        };
        try {
          await updateProductItem(match.id, updates);
          updated++;
        } catch (e: any) {
          failures.push(item.code + ': ' + (e?.message || 'chyba zápisu'));
        }
      }
      setNotice(`Import dokončen: aktualizováno ${updated} produktů; nenalezeno ${unmatched}; nejednoznačné párování ${ambiguous}; chyby zápisu ${failures.length}.`);
      if (failures.length) setError('Nepodařilo se uložit: ' + failures.slice(0, 8).join(' | '));
      setImportItems([]);
      setImportFilename('');
    } finally {
      setImporting(false);
    }
  };

  const missingQuantities = exportProducts.filter(product => !Number.isFinite(Number(product.stockQuantity))).length;

  return <section className="mx-auto max-w-5xl space-y-6">
    <div className="rounded-3xl bg-[#2D2723] p-6 sm:p-8 text-white">
      <div className="flex items-center gap-3"><Package className="h-7 w-7 text-[#ead8bf]" /><div><p className="text-xs uppercase tracking-[.2em] text-[#d9c4a8]">Propojení skladů</p><h2 className="text-2xl font-bold">TRELL – sklad a katalog</h2></div></div>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-white/75">Přenos produktů mezi Luvia Decor a TRELL bez fotografií. Import aktualizuje existující produkty podle kódu skladové karty; pokud kód chybí, zkusí jednoznačnou shodu podle názvu. Nezakládá automaticky nové produkty ani nemaže záznamy.</p>
    </div>

    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-5">
        <div className="flex items-center gap-2 text-[#2D2723]"><FileSpreadsheet className="h-5 w-5" /><h3 className="font-bold">Export Luvia Decor → TRELL</h3></div>
        <p className="mt-2 text-sm text-[#75685d]">XML podle struktury dodaného souboru TRELL a rozšířený CSV s popisy, rozměry a materiálem.</p>
        <button type="button" onClick={() => { downloadFile('Luvia-Decor-TRELL.xml', buildTrellXml(), 'application/xml;charset=utf-8'); setNotice('XML export byl připraven.'); }} className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D2723] px-4 py-3 text-sm font-bold text-white hover:bg-[#493d34]"><Download className="h-4 w-4" /> Stáhnout TRELL XML</button>
        <button type="button" onClick={() => downloadFile('Luvia-Decor-TRELL.csv', buildCsv(), 'text/csv;charset=utf-8')} className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#cbbba9] px-4 py-3 text-sm font-bold text-[#2D2723] hover:bg-[#f7f3ee]"><Download className="h-4 w-4" /> Stáhnout rozšířený CSV</button>
      </div>
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-5">
        <div className="flex items-center gap-2 text-[#2D2723]"><Upload className="h-5 w-5" /><h3 className="font-bold">Import TRELL → Luvia Decor</h3></div>
        <p className="mt-2 text-sm text-[#75685d]">Nahrajte export skladových karet z TRELLu ve formátu XML podle dodané ukázky. Import páruje produkty podle kódu, případně jednoznačného názvu.</p>
        <label className="mt-4 block text-sm font-semibold text-[#51463e]">Soubor TRELL XML
          <input type="file" accept=".xml,text/xml,application/xml" onChange={event => void loadImportFile(event.target.files?.[0])} className="mt-2 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-[#f0e9e1] file:px-3 file:py-2 file:font-semibold" />
        </label>
        <div className="mt-4 space-y-2 text-sm text-[#51463e]">
          <label className="flex items-center gap-2"><input type="checkbox" checked={includeStock} onChange={event => setIncludeStock(event.target.checked)} /> Aktualizovat skladové množství a ID skladu</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={includePrices} onChange={event => setIncludePrices(event.target.checked)} /> Aktualizovat prodejní ceny</label>
        </div>
        {importItems.length > 0 && <div className="mt-4 rounded-xl bg-[#f7f3ee] p-3 text-sm"><strong>{importFilename}</strong><p className="mt-1">{importItems.length} karet připraveno k párování.</p><p className="text-xs text-[#75685d]">První položky: {importItems.slice(0, 3).map(item => item.code + ' – ' + item.name).join('; ')}</p><button disabled={importing} type="button" onClick={() => void applyImport()} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D2723] px-4 py-3 font-bold text-white disabled:opacity-50"><CheckCircle2 className="h-4 w-4" /> {importing ? 'Probíhá import…' : 'Importovat změny do e-shopu'}</button></div>}
      </div>
    </div>

    <label className="flex items-center gap-3 rounded-xl border border-[#e6ddd2] bg-white p-4 text-sm text-[#51463e]"><input type="checkbox" checked={includeHidden} onChange={event => setIncludeHidden(event.target.checked)} className="h-4 w-4 accent-[#2D2723]" /> Zahrnout i produkty skryté v katalogu</label>
    {missingQuantities > 0 && <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><div className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" /> Chybí skladové množství</div><p className="mt-2 leading-6">{missingQuantities} produktů nemá v Luvia Decor zatím vyplněné přesné množství. V XML se proto vyexportuje 0 kusů. Před ostrým přenosem doplňte množství, aby se v TRELLu nepřepsal skutečný stav skladu nulou.</p></div>}
    <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950"><div className="font-bold">Mapování polí podle dodaného TRELL XML</div><p className="mt-2 leading-6">Ukázkový soubor obsahuje 77 skladových karet ve 4 kategoriích. Pole item_kusu je použito jako množství kusů a item_sklad jako ID skladu (v souboru jsou sklady 1 a 2). Kód karty se ukládá do sku. Při exportu se bez vyplněného množství použije 0 a bez ID skladu 1.</p></div>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</div>}
    {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</div>}
    <div className="flex items-center gap-2 text-xs text-[#8a7b6e]"><RefreshCw className="h-3.5 w-3.5" /> Připraveno {exportProducts.length} produktů z {products.length} celkem.</div>
  </section>;
};
