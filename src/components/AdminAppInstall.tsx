import React,{useEffect,useState} from 'react';
import {Download,MonitorSmartphone,Smartphone,Tablet,Tv,ShieldCheck} from 'lucide-react';

type InstallPromptEvent=Event&{
  prompt:()=>Promise<void>;
  userChoice:Promise<{outcome:'accepted'|'dismissed';platform:string}>;
};

export const AdminAppInstall:React.FC=()=>{
  const [installPrompt,setInstallPrompt]=useState<InstallPromptEvent|null>(null);
  const [installed,setInstalled]=useState(false);
  const [installing,setInstalling]=useState(false);
  const [message,setMessage]=useState('');

  useEffect(()=>{
    const isStandalone=()=>window.matchMedia('(display-mode: standalone)').matches||(navigator as any).standalone===true;
    const onPrompt=(event:Event)=>{
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
      setMessage('');
    };
    const onInstalled=()=>{
      setInstalled(true);
      setInstallPrompt(null);
      setMessage('Aplikace Luvia Decor byla úspěšně nainstalována.');
    };
    setInstalled(isStandalone());
    window.addEventListener('beforeinstallprompt',onPrompt);
    window.addEventListener('appinstalled',onInstalled);
    return()=>{
      window.removeEventListener('beforeinstallprompt',onPrompt);
      window.removeEventListener('appinstalled',onInstalled);
    };
  },[]);

  const install=async()=>{
    if(installed||installing)return;
    if(!installPrompt){
      setMessage('Tento prohlížeč nyní nenabízí automatickou instalaci aplikace. Otevři web v podporovaném prohlížeči Chrome nebo Edge.');
      return;
    }
    setInstalling(true);
    setMessage('');
    try{
      await installPrompt.prompt();
      const choice=await installPrompt.userChoice;
      if(choice.outcome==='accepted'){
        setInstalled(true);
        setMessage('Instalace byla potvrzena. Aplikace se přidá do zařízení.');
      }else{
        setMessage('Instalace byla zrušena.');
      }
    }catch(error){
      console.error('Luvia Decor PWA install failed:',error);
      setMessage('Instalaci se nepodařilo spustit. Zkus to prosím znovu.');
    }finally{
      setInstallPrompt(null);
      setInstalling(false);
    }
  };

  return <section className="mb-5 rounded-2xl border border-[#e5d8c8] bg-white p-4 sm:p-5 shadow-sm">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-[#f4ece2] p-3 text-[#725a43]"><MonitorSmartphone className="h-6 w-6"/></div>
        <div>
          <p className="font-bold text-[#2D2723]">Aplikace Luvia Decor – administrace</p>
          <p className="mt-1 max-w-3xl text-sm text-[#75685d]">Nainstaluj administraci jako samostatnou aplikaci. Přihlášení zůstává zabezpečené a data se synchronizují s e-shopem.</p>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-[#8c7355]">
            <span className="inline-flex items-center gap-1"><MonitorSmartphone className="h-3.5 w-3.5"/>PC / notebook</span>
            <span className="inline-flex items-center gap-1"><Tablet className="h-3.5 w-3.5"/>Tablet</span>
            <span className="inline-flex items-center gap-1"><Smartphone className="h-3.5 w-3.5"/>Mobil</span>
            <span className="inline-flex items-center gap-1"><Tv className="h-3.5 w-3.5"/>TV podle podpory systému</span>
          </div>
        </div>
      </div>
      <button type="button" onClick={install} disabled={installed||installing} className="shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-[#2D2723] px-4 py-3 text-sm font-bold text-white disabled:bg-[#e9e3dc] disabled:text-[#75685d]">
        <Download className="h-4 w-4"/>{installed?'Aplikace je nainstalovaná':installing?'Spouštím instalaci…':'Nainstalovat aplikaci'}
      </button>
    </div>
    {message&&<p role="status" aria-live="polite" className="mt-3 rounded-xl bg-[#f7f3ee] px-3 py-2 text-sm text-[#5f5349]">{message}</p>}
    <div className="mt-3 flex items-center gap-2 text-xs text-[#8c7355]"><ShieldCheck className="h-4 w-4 shrink-0"/>Přihlašovací údaje ani databáze se nestahují do instalačního balíčku.</div>
  </section>;
};
