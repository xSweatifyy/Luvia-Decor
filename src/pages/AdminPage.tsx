import React, { useEffect, useState } from 'react';
import { ShoppingBag, Truck, Sparkles, LayoutDashboard, Images, FileText, ShieldCheck, Megaphone, Tag, Gift, Percent, Package } from 'lucide-react';
import { AdminPage as LegacyAdminPage } from './AdminPageLegacy';
import { GiftVoucherManager } from '../components/GiftVoucherManager';
import { ShippingSettingsManager } from '../components/ShippingSettingsManager';
import { ShippingCouponManager } from '../components/ShippingCouponManager';
import { AllCouponsList } from '../components/AllCouponsList';
import { CouponManager } from '../components/CouponManager';
import { OrderStatusCategory } from '../components/OrderStatusCategory';
import { ProductImageLibrary } from '../components/ProductImageLibrary';
import { ProductImageLibraryBridge } from '../components/ProductImageLibraryBridge';
import { GalleryImageLibraryBridge } from '../components/GalleryImageLibraryBridge';
import { InvoiceManager } from '../components/InvoiceManager';
import { PaidCompletedOrdersReport } from '../components/PaidCompletedOrdersReport';
import { ProcessingOrdersPanel } from '../components/ProcessingOrdersPanel';
import { ComplaintPrintManager } from '../components/ComplaintPrintManager';
import { MaintenanceBannerManager } from '../components/MaintenanceBannerManager';
import { useApp } from '../context/AppContext';
import { NewsletterManager } from '../components/NewsletterManager';
import { ChangelogManager } from '../components/ChangelogManager';
import { AuditLogManager } from '../components/AuditLogManager';
import { PlannedSaleManager } from '../components/PlannedSaleManager';
import { TrellExportManager } from '../components/TrellExportManager';
import { InventoryManager } from '../components/InventoryManager';
import { CashbookManager } from '../components/CashbookManager';
import { AdminAppInstall } from '../components/AdminAppInstall';
import { OrderingNotesManager } from '../components/OrderingNotesManager';

export const AdminPage: React.FC = () => {
  const { adminUser } = useApp();
  useEffect(() => {
    if (!adminUser?.email || adminUser.role !== 'admin') return;
    const key = 'luvia_admin_visit_logged_' + adminUser.email;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    void fetch('/api/customer/auth?action=auth&authAction=visit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adminUser }) }).catch(() => {});
  }, [adminUser?.email, adminUser?.role]);
  const [active, setActive] = useState<'main' | 'images' | 'statuses' | 'invoices' | 'audit' | 'maintenance' | 'discounts' | 'giftcards' | 'shippingcoupons' | 'shipping' | 'newsletter' | 'changelog' | 'auditlog' | 'plannedSales' | 'trell' | 'inventory' | 'cashbook' | 'notes'>('main');
  const tabs = [
    { id: 'main' as const, label: 'Přehled administrace', icon: LayoutDashboard },
    { id: 'discounts' as const, label: 'Slevové kódy', icon: Tag },
    { id: 'plannedSales' as const, label: 'Plánované akce', icon: Percent },
    { id: 'inventory' as const, label: 'Sklad produktů', icon: Package },
    { id: 'cashbook' as const, label: 'Pokladna / uzávěrky', icon: FileText },
    { id: 'notes' as const, label: 'Poznámky', icon: FileText },
    { id: 'trell' as const, label: 'TRELL – import / export', icon: Package },
    { id: 'giftcards' as const, label: 'Dárkové karty / vouchery', icon: Gift },
    { id: 'shipping' as const, label: 'Ceny dopravy', icon: Truck },
    { id: 'shippingcoupons' as const, label: 'Doprava zdarma', icon: Truck },
    { id: 'maintenance' as const, label: 'Odstávka / Banner', icon: Megaphone },
    { id: 'newsletter' as const, label: 'Newsletter', icon: Megaphone },
    { id: 'changelog' as const, label: 'Changelog', icon: FileText },
    { id: 'auditlog' as const, label: 'Protokol auditu', icon: ShieldCheck },
    { id: 'images' as const, label: 'Knihovna obrázků', icon: Images },
    { id: 'statuses' as const, label: 'Stavy objednávek', icon: ShoppingBag },
    { id: 'invoices' as const, label: 'Faktury', icon: FileText },
    { id: 'audit' as const, label: 'Kontrola objednávek', icon: ShieldCheck },
  ];
  return <div className="admin-panel min-h-screen bg-[#f7f3ee] text-[#2D2723]" onClickCapture={(event) => { if (adminUser?.role === 'read_only' && !(event.target as HTMLElement).closest('[data-admin-tabs]')) { event.preventDefault(); event.stopPropagation(); } }} onSubmitCapture={(event) => { if (adminUser?.role === 'read_only') { event.preventDefault(); event.stopPropagation(); } }} onChangeCapture={(event) => { if (adminUser?.role === 'read_only') { event.preventDefault(); event.stopPropagation(); } }}>
    {adminUser && <><div className="relative overflow-hidden bg-[#2D2723] text-white"><div className="absolute inset-0 opacity-30 bg-[radial-gradient(circle_at_20%_0%,#b79a78,transparent_35%),radial-gradient(circle_at_90%_100%,#765d45,transparent_40%)]" /><div className="relative max-w-[1500px] mx-auto px-4 sm:px-6 lg:px-8 py-7 sm:py-9"><div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6"><div className="flex items-center gap-4"><div className="h-14 w-14 rounded-2xl bg-white/10 border border-white/15 backdrop-blur flex items-center justify-center shadow-xl"><Sparkles className="w-7 h-7 text-[#ead8bf]" /></div><div><p className="text-[10px] uppercase tracking-[0.24em] text-[#d9c4a8] font-bold">Luvia Decor</p><h1 className="font-editorial text-2xl sm:text-3xl font-bold tracking-tight">Administrace e-shopu</h1><p className="text-xs text-white/60 mt-1">Centrální správa produktů, objednávek, dopravy a obsahu.</p></div></div><div className="flex items-center gap-3 self-start lg:self-center rounded-2xl bg-white/10 border border-white/10 px-4 py-3 backdrop-blur"><div className="h-9 w-9 rounded-full bg-[#d8c0a0] text-[#2D2723] flex items-center justify-center text-xs font-black">{(adminUser.name || adminUser.email || 'A').charAt(0).toUpperCase()}</div><div className="min-w-0"><p className="text-xs font-bold truncate max-w-[210px]">{adminUser.name || 'Administrátor'}</p><p className="text-[10px] text-white/55 truncate max-w-[210px]">{adminUser.email}</p></div></div></div></div></div><div className="sticky top-0 z-40 px-3 sm:px-6 lg:px-8 -mt-1 pt-3"><div className="max-w-[1500px] mx-auto rounded-2xl border border-[#e6ddd2] bg-white/95 backdrop-blur-xl shadow-[0_12px_40px_rgba(74,55,40,.12)] p-2"><div data-admin-tabs className="flex items-center gap-1.5 overflow-x-auto">{tabs.filter(({ id }) => id !== 'changelog' || adminUser?.role === 'admin' || adminUser?.role === 'read_only').map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => setActive(id)} className={`shrink-0 flex items-center gap-2 rounded-xl px-3.5 sm:px-4 py-2.5 text-xs font-bold transition-all ${active === id ? 'bg-[#2D2723] text-white shadow-md translate-y-[-1px]' : 'text-[#67594e] hover:bg-[#f5efe8]'}`}><Icon className="w-4 h-4" />{label}</button>)}</div></div></div></>}
    <div className="max-w-[1500px] mx-auto px-2 sm:px-4 lg:px-6 pt-5 pb-14">{adminUser && <AdminAppInstall />}{active === 'notes' && adminUser ? <OrderingNotesManager /> : active === 'cashbook' && adminUser ? <CashbookManager /> : active === 'inventory' && adminUser ? <InventoryManager /> : active === 'trell' && adminUser ? <TrellExportManager /> : active === 'plannedSales' && adminUser ? <PlannedSaleManager /> : active === 'discounts' && adminUser ? <><CouponManager /><AllCouponsList /></> : active === 'giftcards' && adminUser ? <GiftVoucherManager /> : active === 'shipping' && adminUser ? <ShippingSettingsManager /> : active === 'shippingcoupons' && adminUser ? <ShippingCouponManager /> : active === 'maintenance' && adminUser ? <MaintenanceBannerManager /> : active === 'newsletter' && adminUser ? <NewsletterManager /> : active === 'changelog' && (adminUser?.role === 'admin' || adminUser?.role === 'read_only') ? <ChangelogManager adminUser={adminUser} /> : active === 'auditlog' && (adminUser?.role === 'admin' || adminUser?.role === 'read_only') ? <AuditLogManager adminUser={adminUser} /> : active === 'images' && adminUser ? <ProductImageLibrary /> : active === 'statuses' && adminUser ? <OrderStatusCategory />  : active === 'invoices' && adminUser ? <InvoiceManager /> : active === 'audit' && adminUser ? <div className="space-y-5"><ProcessingOrdersPanel /><PaidCompletedOrdersReport /></div> : <div className="space-y-5"><LegacyAdminPage /><ComplaintPrintManager /></div>}</div>
    {adminUser && <><ProductImageLibraryBridge /><GalleryImageLibraryBridge /></>}
  </div>;
};