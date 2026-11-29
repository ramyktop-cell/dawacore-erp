import React, { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

const DISMISS_STORAGE_KEY = 'madarcore_pwa_prompt_dismissed_at';
const DISMISS_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
  return isIos && isSafari;
}

function wasRecentlyDismissed(): boolean {
  try {
    const raw = localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < DISMISS_DURATION_MS;
  } catch {
    return false;
  }
}

export const PwaInstallPrompt: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => isStandaloneMode() || wasRecentlyDismissed());
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (isStandaloneMode() || wasRecentlyDismissed()) return;

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setDismissed(false);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setShowIosTip(false);
      setDismissed(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    if (isIosSafari()) {
      setShowIosTip(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt || installing) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
        setDismissed(true);
      }
    } finally {
      setInstalling(false);
    }
  };

  if (dismissed || (!deferredPrompt && !showIosTip)) {
    return null;
  }

  return (
    <div
      dir="rtl"
      className="fixed bottom-4 left-4 right-4 sm:right-auto sm:left-4 sm:w-[360px] z-[90] rounded-2xl bg-[#582949] text-white shadow-2xl border border-white/15 p-4 flex items-start gap-3"
    >
      <img
        src="/icons/icon-192.png"
        alt="MadarCore"
        className="w-11 h-11 rounded-xl shrink-0 border border-white/20 bg-white/10 object-cover"
      />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-black leading-tight">تثبيت تطبيق MadarCore</h3>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="إغلاق"
            className="text-white/70 hover:text-white p-0.5 rounded-lg transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {deferredPrompt ? (
          <>
            <p className="text-xs text-white/80 mt-1 leading-relaxed">
              ثبّت النظام كتطبيق مستقل على جهازك للوصول السريع والعمل بملء الشاشة.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={handleInstall}
                disabled={installing}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#00A8A8] hover:bg-[#009292] disabled:opacity-60 px-3.5 py-1.5 text-xs font-bold text-white shadow transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{installing ? 'جاري التثبيت...' : 'تثبيت الآن'}</span>
              </button>
              <button
                type="button"
                onClick={handleDismiss}
                className="rounded-xl bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-semibold text-white/90 transition"
              >
                لاحقاً
              </button>
            </div>
          </>
        ) : (
          <p className="text-xs text-white/85 mt-1 leading-relaxed flex flex-wrap items-center gap-1">
            <span>لتثبيت التطبيق على الآيفون: اضغط</span>
            <Share className="w-3.5 h-3.5 inline text-[#00D2D2]" />
            <span>ثم اختر</span>
            <strong className="text-white">«إضافة إلى الشاشة الرئيسية»</strong>.
          </p>
        )}
      </div>
    </div>
  );
};
