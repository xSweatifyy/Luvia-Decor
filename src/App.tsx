/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { AppProvider, useApp } from './context/AppContext';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { ProductDetailModal } from './components/ProductDetailModal';
import { ToastContainer } from './components/Toast';
const HomePage = lazy(() => import('./pages/HomePage').then(m => ({ default: m.HomePage })));
const CatalogPage = lazy(() => import('./pages/CatalogPage').then(m => ({ default: m.CatalogPage })));
const CustomOrderPage = lazy(() => import('./pages/CustomOrderPage').then(m => ({ default: m.CustomOrderPage })));
const GalleryPage = lazy(() => import('./pages/GalleryPage').then(m => ({ default: m.GalleryPage })));
const ContactPage = lazy(() => import('./pages/ContactPage').then(m => ({ default: m.ContactPage })));
const CheckoutCartPage = lazy(() => import('./pages/CheckoutCartPage').then(m => ({ default: m.CheckoutCartPage })));
const TermsPage = lazy(() => import('./pages/TermsPage').then(m => ({ default: m.TermsPage })));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage').then(m => ({ default: m.PrivacyPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then(m => ({ default: m.AdminPage })));
const GiftCardPage = lazy(() => import('./pages/GiftCardPage').then(m => ({ default: m.GiftCardPage })));
const GiftCardBalancePage = lazy(() => import('./pages/GiftCardBalancePage').then(m => ({ default: m.GiftCardBalancePage })));
const ComplaintPage = lazy(() => import('./pages/ComplaintPage').then(m => ({ default: m.ComplaintPage })));
const CustomerAccountPage = lazy(() => import('./pages/CustomerAccountPage').then(m => ({ default: m.CustomerAccountPage })));
import { GiftCardPaymentEnhancer } from './components/GiftCardPaymentEnhancer';
import { CookieConsent, getCookieConsent } from './components/CookieConsent';
import { TermsAgreementEnhancer } from './components/TermsAgreementEnhancer';
import { CouponApiCompat } from './components/CouponApiCompat';
import { ConsultationTermsSection } from './components/ConsultationTermsSection';
import { MaintenanceBanner } from './components/MaintenanceBanner';
import { AutumnAtmosphere } from './components/AutumnAtmosphere';
import { MaintenancePage } from './components/MaintenancePage';

const GiftCardShortcut: React.FC = () => { const { page, setPage, config, adminUser } = useApp(); if(page==='admin'||page==='gift-card'||page==='gift-card-balance') return null; return <div className="border-b border-[#E8DFD5] bg-[#FAF6F0]"><div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-center gap-x-6 gap-y-2"><button type="button" onClick={()=>setPage('gift-card')} className="text-[11px] sm:text-xs font-bold tracking-wide text-[#75604B] hover:text-[#2D2723] transition">🎁 Dárková karta · od 200 Kč · doručení e-mailem</button><a href="/api/withdrawal" className="inline-flex items-center gap-1.5 rounded-full border border-[#8C7355] bg-white px-3.5 py-1.5 text-[11px] sm:text-xs font-bold tracking-wide text-[#5D4937] shadow-sm hover:bg-[#8C7355] hover:text-white transition">Odstoupit od smlouvy <span aria-hidden="true">→</span></a></div></div>; };

const AppContent: React.FC = () => {
  const { page, setPage, config, adminUser } = useApp();
  const [analyticsConsent, setAnalyticsConsent] = useState(getCookieConsent() === 'all');
  const [saleNow, setSaleNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setSaleNow(Date.now()), 15000); return () => window.clearInterval(timer); }, []);
  const plannedSale = config.plannedSale;
  const showSaleBanner = page !== 'admin' && Boolean(plannedSale?.enabled && new Date(plannedSale.startsAt).getTime() <= saleNow && (!plannedSale.endsAt || new Date(plannedSale.endsAt).getTime() > saleNow));
  useEffect(() => {
    // Make the installable PWA manifest available only inside the admin area.
    const existing = document.querySelector<HTMLLinkElement>('link[rel="manifest"][data-admin-only="true"]');
    if (page === 'admin') {
      if (!existing) {
        const manifest = document.createElement('link');
        manifest.rel = 'manifest';
        manifest.href = '/manifest.webmanifest';
        manifest.dataset.adminOnly = 'true';
        document.head.appendChild(manifest);
      }
    } else {
      existing?.remove();
    }
    return () => {
      if (page === 'admin') document.querySelector('link[rel="manifest"][data-admin-only="true"]')?.remove();
    };
  }, [page]);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'smooth' }); }, [page]);
  useEffect(() => {
    const openTerms = () => setPage('terms'); const openPrivacy = () => setPage('privacy');
    window.addEventListener('open-terms', openTerms); window.addEventListener('open-privacy', openPrivacy);
    const handleTermsClick = (event: MouseEvent) => { const target = event.target as HTMLElement | null; const control = target?.closest('button, a'); if (!control) return; const text = (control.textContent || '').toLowerCase(); if (text.includes('obchodní podmínky')) { event.preventDefault(); event.stopPropagation(); setPage('terms'); } else if (text.includes('ochrana osobních údajů') || text.includes('gdpr')) { event.preventDefault(); event.stopPropagation(); setPage('privacy'); } };
    document.addEventListener('click', handleTermsClick, true);
    return () => { window.removeEventListener('open-terms', openTerms); window.removeEventListener('open-privacy', openPrivacy); document.removeEventListener('click', handleTermsClick, true); };
  }, [setPage]);
  if (config.maintenanceMode && page !== 'admin' && adminUser?.role !== 'admin') return <MaintenancePage />;
  return <Suspense fallback={<div className="min-h-screen bg-[#FCFAF7] flex items-center justify-center"><div className="text-xs text-[#8C7355] font-semibold tracking-widest uppercase">Načítání…</div></div>}><div className="autumn-theme min-h-screen bg-[#FCFAF7] text-[#2D2723] flex flex-col font-sans selection:bg-[#8C7355] selection:text-white"><AutumnAtmosphere/><CouponApiCompat/>{showSaleBanner && plannedSale && <div className="bg-rose-700 text-white text-center px-4 py-2.5 text-xs sm:text-sm font-semibold tracking-wide">{plannedSale.title || 'Časově omezená akce'} · sleva {plannedSale.discountPercent} % na celý sortiment (kromě dárkových karet)</div>}<Navbar/><MaintenanceBanner/><GiftCardShortcut/><main className="flex-1">
    {page === 'home' && <HomePage/>}
    {page === 'catalog' && <CatalogPage/>}
    {page === 'custom-order' && <><CustomOrderPage/><ConsultationTermsSection/></>}
    {page === 'gallery' && <GalleryPage/>}
    {page === 'contact' && <ContactPage/>}
    {page === 'cart' && <CheckoutCartPage/>}
    {page === 'gift-card' && <GiftCardPage/>}
    {page === 'gift-card-balance' && <GiftCardBalancePage/>}
    {page === 'terms' && <TermsPage/>}
    {page === 'privacy' && <PrivacyPage/>}
    {page === 'complaint' && <ComplaintPage/>}
    {page === 'account' && <CustomerAccountPage/>}
    {page === 'admin' && <AdminPage/>}
  </main><Footer/><ProductDetailModal/><ToastContainer/><GiftCardPaymentEnhancer/><TermsAgreementEnhancer/>{analyticsConsent&&<Analytics/>}<CookieConsent onConsent={(choice)=>setAnalyticsConsent(choice==='all')}/></div></Suspense>;
};
export default function App(){return <AppProvider><AppContent/></AppProvider>}
