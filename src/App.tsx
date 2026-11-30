import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Navbar } from './components/Navbar';
import { LoginPage } from './components/LoginPage';
import { AdminDashboard } from './components/AdminDashboard';
import { CaDashboard } from './components/CaDashboard';
import { VerificationPage } from './components/VerificationPage';
import { PublicStudentFormPage } from './components/PublicStudentFormPage';
import { PrivacyPolicyPage } from './components/PrivacyPolicyPage';
import { TermsOfServicePage } from './components/TermsOfServicePage';
import { BrandLogo } from './components/BrandLogo';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ShieldAlert, LogOut } from 'lucide-react';

type PublicView = 'app' | 'verify' | 'form' | 'privacy' | 'terms';

function resolveRouteFromLocation(): { view: PublicView; certId: string; formId: string } {
  if (typeof window === 'undefined') {
    return { view: 'app', certId: '', formId: '' };
  }
  const urlParams = new URLSearchParams(window.location.search);
  const verifyParam = urlParams.get('verify');
  const rawPath = window.location.pathname.replace(/\/+$/, '') || '/';

  if (rawPath === '/privacy') {
    return { view: 'privacy', certId: '', formId: '' };
  }
  if (rawPath === '/terms') {
    return { view: 'terms', certId: '', formId: '' };
  }
  if (rawPath.startsWith('/form/')) {
    const idFromPath = decodeURIComponent(rawPath.replace('/form/', '').split('/')[0] || '').trim();
    if (idFromPath) {
      return { view: 'form', certId: '', formId: idFromPath };
    }
  }
  if (verifyParam) {
    return { view: 'verify', certId: decodeURIComponent(verifyParam).trim(), formId: '' };
  }
  if (rawPath.startsWith('/verify/')) {
    const idFromPath = decodeURIComponent(rawPath.replace('/verify/', '').split('/')[0] || '').trim();
    if (idFromPath) {
      return { view: 'verify', certId: idFromPath, formId: '' };
    }
  }
  return { view: 'app', certId: '', formId: '' };
}

function AppContent() {
  const { currentUser, role, caProfile, adminProfile, isLoading, authError, logout } = useAuth();
  const initialRoute = resolveRouteFromLocation();
  const [currentView, setCurrentView] = useState<PublicView>(initialRoute.view);
  const [verificationCertId, setVerificationCertId] = useState<string>(initialRoute.certId);
  const [publicFormId, setPublicFormId] = useState<string>(initialRoute.formId);

  const navigateTo = (path: string, view: PublicView) => {
    setCurrentView(view);
    if (typeof window !== 'undefined') {
      if (window.history.pushState) {
        window.history.pushState({}, document.title, path);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Sync URL params and browser back/forward navigation for public routes (/privacy, /terms, /verify/:id, /form/:id)
  useEffect(() => {
    const syncFromUrl = () => {
      const next = resolveRouteFromLocation();
      setCurrentView(next.view);
      setVerificationCertId(next.certId);
      setPublicFormId(next.formId);
    };
    syncFromUrl();
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, []);

  if (currentView === 'privacy') {
    return (
      <PrivacyPolicyPage
        onNavigateHome={() => navigateTo('/', 'app')}
        onNavigateTerms={() => navigateTo('/terms', 'terms')}
      />
    );
  }

  if (currentView === 'terms') {
    return (
      <TermsOfServicePage
        onNavigateHome={() => navigateTo('/', 'app')}
        onNavigatePrivacy={() => navigateTo('/privacy', 'privacy')}
      />
    );
  }

  if (currentView === 'form' && publicFormId) {
    return (
      <PublicStudentFormPage
        formId={publicFormId}
        onBackToApp={() => {
          navigateTo('/', 'app');
        }}
      />
    );
  }

  if (currentView === 'verify') {
    return (
      <VerificationPage
        initialCertId={verificationCertId}
        onBackToApp={() => {
          navigateTo('/', 'app');
        }}
      />
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="mb-4 animate-pulse">
          <BrandLogo size="lg" />
        </div>
        <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-xs text-gray-500 font-medium tracking-wide">
          Loading Campus Ambassador System...
        </p>
      </div>
    );
  }

  // Not signed in
  if (!currentUser || !role) {
    // If signed in but no recognized role
    if (currentUser && !role) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-gray-200 p-8 max-w-md w-full shadow-lg text-center space-y-4">
            <div className="w-12 h-12 bg-amber-100 text-amber-600 rounded-full flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-gray-900">
              Access Restricted
            </h2>
            <p className="text-xs text-gray-600 leading-relaxed">
              Your Google account <span className="font-semibold text-gray-900 font-mono">"{currentUser.email}"</span> could not be signed in as an authorized Campus Ambassador or Super Administrator for Campus Ambassador System.
            </p>
            {authError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 leading-relaxed text-left break-words">
                <span className="font-bold block mb-0.5">Reason:</span>
                {authError}
              </div>
            )}
            <p className="text-[11px] text-gray-400">
              Please contact the Super Admin at <span className="font-mono text-blue-600">ayushinfinity98@gmail.com</span> for access assistance.
            </p>
            <div className="pt-2">
              <button
                onClick={() => logout()}
                className="w-full py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition flex items-center justify-center space-x-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out & Try Another Account</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <LoginPage
        onGoToVerify={() => navigateTo('/verify', 'verify')}
        onGoToPrivacy={() => navigateTo('/privacy', 'privacy')}
        onGoToTerms={() => navigateTo('/terms', 'terms')}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col text-slate-800">
      <Navbar onGoToVerify={() => navigateTo('/verify', 'verify')} />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {role === 'superadmin' || role === 'supreme' || role === 'admin' ? (
          <AdminDashboard
            adminUid={currentUser.uid}
            adminEmail={currentUser.email || 'admin@google.com'}
          />
        ) : caProfile ? (
          <CaDashboard
            ca={caProfile}
            actorEmail={currentUser.email || caProfile.email}
          />
        ) : (
          <div className="p-8 text-center text-gray-500">
            Ambassador profile missing. Please log out and sign in again.
          </div>
        )}
      </main>

      <footer className="bg-white border-t border-gray-200 py-4 px-4 text-center text-xs text-gray-400 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <span>Campus Ambassador System &bull; Certificate Management Platform</span>
        <span>&bull;</span>
        <a
          href="/privacy"
          onClick={(e) => {
            e.preventDefault();
            navigateTo('/privacy', 'privacy');
          }}
          className="text-gray-500 hover:text-blue-600 hover:underline"
        >
          Privacy Policy
        </a>
        <span>&bull;</span>
        <a
          href="/terms"
          onClick={(e) => {
            e.preventDefault();
            navigateTo('/terms', 'terms');
          }}
          className="text-gray-500 hover:text-blue-600 hover:underline"
        >
          Terms of Service
        </a>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
      <OfflineIndicator />
    </AuthProvider>
  );
}
