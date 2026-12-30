import React, { useMemo, useState } from 'react';
import { Download, RefreshCw, FileSpreadsheet, AlertTriangle, Package } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Product } from '../types';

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

export const TrellExportManager: React.FC = () => {
  const { products, categories } = useApp();
  const [includeHidden, setIncludeHidden] = useState(true);
  const [notice, setNotice] = useState('');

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
      <item_kusu>${Number((product as any).stockQuantity ?? (product.inStock ? 1 : 0))}</item_kusu>
      <item_price>${Number(product.price || 0).toFixed(2).replace('.', ',')}</item_price>
      <item_sklad>1</item_sklad>
      <item_code>${xmlEscape((product as any).sku || product.id)}</item_code>
    </item>`).join('\n')}
  </kategorie>`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<sortiment>\n${categoryXml}\n</sortiment>\n`;
  };

  const buildCsv = () => {
    const headers = ['Kód produktu', 'Název', 'Kategorie', 'Cena CZK', 'Skladem', 'Množství', 'Krátký popis', 'Popis', 'Rozměry', 'Materiál'];
    const rows = exportProducts.map(product => [
      (product as any).sku || product.id,
      product.title,
      getCategoryName(product, categories),
      Number(product.price || 0).toFixed(2),
      product.inStock ? 'Ano' : 'Ne',
      (product as any).stockQuantity ?? '',
      product.shortDescription || '',
      product.description || '',
      product.dimensions || '',
      product.materials || '',
    ]);
    return '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(';')).join('\r\n');
  };

  return <section className="mx-auto max-w-5xl space-y-6">
    <div className="rounded-3xl bg-[#2D2723] p-6 sm:p-8 text-white">
      <div className="flex items-center gap-3"><Package className="h-7 w-7 text-[#ead8bf]" /><div><p className="text-xs uppercase tracking-[.2em] text-[#d9c4a8]">Propojení skladů</p><h2 className="text-2xl font-bold">TRELL – export katalogu</h2></div></div>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-white/75">Export produktů Luvia Decor bez fotografií. XML vychází ze struktury dodaného souboru Trell.xml; CSV navíc obsahuje popisy a další údaje, které základní XML vzor neobsahuje.</p>
    </div>
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-5">
        <div className="flex items-center gap-2 text-[#2D2723]"><FileSpreadsheet className="h-5 w-5" /><h3 className="font-bold">TRELL XML</h3></div>
        <p className="mt-2 text-sm text-[#75685d]">Kategorie, název, cena, kód a dostupnost. Formát podle dodaného exportu TRELL.</p>
        <button type="button" onClick={() => { downloadFile('Luvia-Decor-TRELL.xml', buildTrellXml(), 'application/xml;charset=utf-8'); setNotice('XML export byl připraven. Před ostrým importem ověřte mapování množství a skladu v TRELLu.'); }} className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D2723] px-4 py-3 text-sm font-bold text-white hover:bg-[#493d34]"><Download className="h-4 w-4" /> Stáhnout XML pro TRELL</button>
      </div>
      <div className="rounded-2xl border border-[#e6ddd2] bg-white p-5">
        <div className="flex items-center gap-2 text-[#2D2723]"><FileSpreadsheet className="h-5 w-5" /><h3 className="font-bold">Rozšířený CSV</h3></div>
        <p className="mt-2 text-sm text-[#75685d]">Navíc krátké a dlouhé popisy, rozměry, materiál a stav skladu. Importní kompatibilita CSV závisí na nastavení TRELLu.</p>
        <button type="button" onClick={() => { downloadFile('Luvia-Decor-TRELL-rozsireny.csv', buildCsv(), 'text/csv;charset=utf-8'); setNotice('Rozšířený CSV export byl připraven.'); }} className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#cbbba9] px-4 py-3 text-sm font-bold text-[#2D2723] hover:bg-[#f7f3ee]"><Download className="h-4 w-4" /> Stáhnout rozšířený CSV</button>
      </div>
    </div>
    <label className="flex items-center gap-3 rounded-xl border border-[#e6ddd2] bg-white p-4 text-sm text-[#51463e]"><input type="checkbox" checked={includeHidden} onChange={event => setIncludeHidden(event.target.checked)} className="h-4 w-4 accent-[#2D2723]" /> Zahrnout i produkty skryté v katalogu</label>
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
      <div className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" /> Důležité před importem</div>
      <p className="mt-2 leading-6">V dodaném XML je pole item_kusu a item_sklad, ale jejich přesný význam a pravidla importu je nutné potvrdit v TRELLu. Pokud produkt nemá číselné stockQuantity, exportuje se do item_kusu pouze 1 (skladem) nebo 0 (není skladem); item_sklad je nastaven na sklad 1. Kód produktu je SKU, pokud existuje, jinak interní ID produktu. Tento export sám o sobě nezajišťuje obousměrnou synchronizaci ani automatický import objednávek.</p>
    </div>
    {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</div>}
    <div className="flex items-center gap-2 text-xs text-[#8a7b6e]"><RefreshCw className="h-3.5 w-3.5" /> Aktuálně připraveno {exportProducts.length} produktů z {products.length} celkem.</div>
  </section>;
};
