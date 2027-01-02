import React from 'react';
import { Download, Monitor, Smartphone, ShieldCheck } from 'lucide-react';

const WINDOWS_INSTALLER = 'https://github.com/xSweatifyy/Luvia-Decor/releases/download/admin-apps-latest/Luvia-Decor-Admin-Setup-1.0.0.exe';
const ANDROID_INSTALLER = 'https://github.com/xSweatifyy/Luvia-Decor/releases/download/admin-apps-latest/Luvia-Decor-Admin.apk';

export const AdminAppInstall: React.FC = () => (
  <section className="mb-5 rounded-2xl border border-[#e5d8c8] bg-white p-4 sm:p-5 shadow-sm">
    <div className="flex items-start gap-3">
      <div className="rounded-xl bg-[#f4ece2] p-3 text-[#725a43]"><Download className="h-6 w-6" /></div>
      <div className="min-w-0 flex-1">
        <p className="font-bold text-[#2D2723]">Luvia Decor – samostatná administrace</p>
        <p className="mt-1 max-w-3xl text-sm text-[#75685d]">Stáhni si aplikaci přímo do zařízení. Otevře administraci v samostatném okně, zachová přihlášení a používá stejná živá data jako webový e-shop.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <a href={WINDOWS_INSTALLER} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D2723] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#514238]">
              <Monitor className="h-4 w-4" /> Stáhnout pro Windows 10/11 (.exe)
            </a>
            <p className="mt-2 text-xs text-[#75685d]">Vývojář: <span className="font-semibold text-[#2D2723]">Luvia-Decor.cz</span></p>
          </div>
          <div className="min-w-0">
            <a href={ANDROID_INSTALLER} className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#d9c9b7] bg-[#f7f3ee] px-4 py-3 text-sm font-bold text-[#3d3027] transition hover:bg-[#eee5da]">
              <Smartphone className="h-4 w-4" /> Stáhnout pro Android (.apk)
            </a>
            <p className="mt-2 text-xs text-[#75685d]">Vývojář: <span className="font-semibold text-[#2D2723]">Luvia-Decor.cz</span></p>
          </div>
        </div>
      </div>
    </div>
    <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#f7f3ee] px-3 py-2.5 text-xs leading-relaxed text-[#6e5c4c]">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
      <span>Aplikace se připojuje zabezpečeně k webu Luvia Decor. Pro přihlášení a práci s objednávkami, skladem, pokladnou a fakturami je potřeba internet. Instalační soubor neobsahuje hesla ani kopii databáze.</span>
    </div>
  </section>
);
