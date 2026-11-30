import React, { useState } from 'react';
import { Download, Smartphone, Share, MoreVertical, X, CheckCircle2 } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'banner';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'compact' }) => {
  const { isInstallable, isInstalled, isIOS, isMobile, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  // Suppress completely when already running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  // Show either when browser provides native beforeinstallprompt OR on mobile browsers (iOS Safari / mobile fallback)
  if (!isInstallable && !isIOS && !isMobile) {
    return null;
  }

  const handleAction = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuideModal(true);
    }
  };

  return (
    <>
      {variant === 'banner' ? (
        <div className="p-3.5 bg-blue-50/90 border border-blue-200 rounded-2xl flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-gray-900">Install Campus Ambassador App</p>
              <p className="text-[11px] text-gray-600 truncate">
                Add to your mobile home screen for app-style access.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleAction}
            className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center space-x-1.5 shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isInstallable ? 'Install App' : 'Install'}</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleAction}
          className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-2xs transition"
          title="Install as Mobile / Desktop App"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{isInstallable ? 'Install App' : isIOS ? 'Install on iOS' : 'Install App'}</span>
        </button>
      )}

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuideModal(false);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl border border-gray-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                  <Smartphone className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-gray-900">
                  {isIOS ? 'Install on iPhone / iPad' : 'Install on Mobile Browser'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-3 text-xs text-gray-700 leading-relaxed">
                <p>Follow these quick steps in Safari to install the app on your home screen:</p>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <p className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">1</span>
                    <span>Tap the <Share className="w-3.5 h-3.5 inline text-blue-600 mx-0.5" /> <strong>Share</strong> button in Safari&apos;s toolbar.</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">2</span>
                    <span>Scroll down and tap <strong>Add to Home Screen</strong>.</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">3</span>
                    <span>Tap <strong>Add</strong> to launch it like a native app.</span>
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-gray-700 leading-relaxed">
                <p>If Chrome hasn&apos;t shown the automatic popup yet, you can install directly from your browser menu:</p>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <p className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">1</span>
                    <span>Open this link in <strong>Chrome</strong> (not inside WhatsApp/Instagram).</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">2</span>
                    <span>Tap the <MoreVertical className="w-3.5 h-3.5 inline text-gray-700" /> menu in the top-right corner.</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">3</span>
                    <span>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</span>
                  </p>
                </div>
              </div>
            )}

            <div className="flex items-center text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
              <CheckCircle2 className="w-4 h-4 mr-1.5 shrink-0 text-emerald-600" />
              <span>Once installed, the app opens full-screen without the browser address bar.</span>
            </div>

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};
