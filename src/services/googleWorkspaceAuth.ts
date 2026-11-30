import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect
} from 'firebase/auth';
import { auth } from '../firebase/config';

export const MAIN_ADMIN_EMAIL = 'ayushinfinity98@gmail.com';
export const SUPREME_ADMIN_EMAIL = 'ayushriva123@gmail.com';
export const PRIVILEGED_ADMIN_EMAILS = [MAIN_ADMIN_EMAIL, SUPREME_ADMIN_EMAIL] as const;

export const PENDING_OAUTH_FLOW_KEY = 'gsap_pending_oauth_flow_v1';
export const ADMIN_RETURN_TAB_KEY = 'gsap_admin_return_tab_v1';

export interface PendingOAuthFlow {
  mode: 'login' | 'workspace';
  returnTab?: string;
  startedAt: number;
}

export class WorkspaceRedirectStartedError extends Error {
  constructor(message = 'Redirecting to Google for mobile authorization...') {
    super(message);
    this.name = 'WorkspaceRedirectStartedError';
  }
}

export function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
}

export function isInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /FBAN|FBAV|Instagram|WhatsApp|Line\/|MicroMessenger|Twitter|Snapchat|LinkedInApp|TikTok|BytedanceWebview|\bwv\b/i.test(
    ua
  );
}

export function isInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isPrivilegedAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const norm = email.toLowerCase().trim();
  return PRIVILEGED_ADMIN_EMAILS.some(allowed => allowed.toLowerCase() === norm);
}

export function getAdminRoleForEmail(email?: string | null): 'superadmin' | 'supreme' | null {
  if (!email) return null;
  const norm = email.toLowerCase().trim();
  if (norm === MAIN_ADMIN_EMAIL.toLowerCase()) return 'superadmin';
  if (norm === SUPREME_ADMIN_EMAIL.toLowerCase()) return 'supreme';
  return null;
}

export function formatPrivilegedAdminEmails(): string {
  return `${MAIN_ADMIN_EMAIL} or ${SUPREME_ADMIN_EMAIL}`;
}

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/presentations.readonly',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/drive.readonly'
] as const;

// Strictly in-memory token storage (never stored in localStorage, sessionStorage, or Firestore)
let inMemoryAccessToken: string | null = null;
let inMemoryAuthorizedEmail: string | null = null;
let inMemoryExpiresAt = 0;
let workspaceAuthFlowActive = false;

type TokenListener = () => void;
const listeners = new Set<TokenListener>();

function notifyListeners() {
  listeners.forEach(fn => {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  });
}

export function markWorkspaceAuthFlowActive(active: boolean) {
  workspaceAuthFlowActive = active;
}

export function isWorkspaceAuthFlowActive(): boolean {
  return workspaceAuthFlowActive;
}

export function savePendingOAuthFlow(flow: PendingOAuthFlow) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(PENDING_OAUTH_FLOW_KEY, JSON.stringify(flow));
    if (flow.returnTab) {
      sessionStorage.setItem(ADMIN_RETURN_TAB_KEY, flow.returnTab);
    }
  } catch {
    // ignore storage errors
  }
}

export function consumePendingOAuthFlow(): PendingOAuthFlow | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(PENDING_OAUTH_FLOW_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_OAUTH_FLOW_KEY);
    const parsed = JSON.parse(raw) as PendingOAuthFlow;
    if (parsed && Date.now() - (parsed.startedAt || 0) < 15 * 60 * 1000) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

export function savePendingAdminTab(tab: string) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(ADMIN_RETURN_TAB_KEY, tab);
  } catch {
    // ignore
  }
}

export function consumePendingAdminTab(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = sessionStorage.getItem(ADMIN_RETURN_TAB_KEY);
    if (val) {
      sessionStorage.removeItem(ADMIN_RETURN_TAB_KEY);
      return val;
    }
  } catch {
    // ignore
  }
  return null;
}

export function subscribeWorkspaceAuth(listener: TokenListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setWorkspaceAuthToken(token: string | null, email?: string | null) {
  if (!token) {
    clearWorkspaceAuthToken();
    return;
  }
  inMemoryAccessToken = token;
  inMemoryAuthorizedEmail = email ? email.toLowerCase().trim() : null;
  // Google OAuth access tokens typically last 60 minutes; refresh proactively after 55 minutes
  inMemoryExpiresAt = Date.now() + 55 * 60 * 1000;
  notifyListeners();
}

export function clearWorkspaceAuthToken() {
  inMemoryAccessToken = null;
  inMemoryAuthorizedEmail = null;
  inMemoryExpiresAt = 0;
  notifyListeners();
}

export function getWorkspaceAuthToken(): string | null {
  if (!inMemoryAccessToken) return null;
  if (inMemoryExpiresAt > 0 && Date.now() > inMemoryExpiresAt) {
    clearWorkspaceAuthToken();
    return null;
  }
  return inMemoryAccessToken;
}

export function getWorkspaceAuthorizedEmail(): string | null {
  return getWorkspaceAuthToken() ? inMemoryAuthorizedEmail : null;
}

export function getActiveAdminGmailEmail(): string {
  const authorized = getWorkspaceAuthorizedEmail();
  if (authorized && isPrivilegedAdminEmail(authorized)) {
    return authorized;
  }
  return MAIN_ADMIN_EMAIL;
}

export function isAdminGmailAuthorized(): boolean {
  const token = getWorkspaceAuthToken();
  const email = getWorkspaceAuthorizedEmail();
  return Boolean(token && isPrivilegedAdminEmail(email));
}

export function createWorkspaceGoogleProvider(loginHint?: string): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  WORKSPACE_SCOPES.forEach(scope => provider.addScope(scope));
  provider.setCustomParameters({
    prompt: 'consent select_account',
    ...(loginHint ? { login_hint: loginHint } : {})
  });
  return provider;
}

export function shouldFallbackToRedirect(error: any): boolean {
  if (isInsideIframe()) return false;
  const code = (error?.code || '').toLowerCase();
  const msg = (error?.message || '').toLowerCase();

  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/cancelled-popup-request' ||
    code === 'auth/web-storage-unsupported'
  ) {
    return true;
  }

  // Mobile browsers frequently sever window.opener during Google 2FA / tab switches
  if (isMobileBrowser() && (code === 'auth/popup-closed-by-user' || msg.includes('popup'))) {
    return true;
  }

  return false;
}

export function formatMobileOAuthError(err: any): string {
  const code = err?.code || '';
  const msg = err?.message || 'Google authorization failed.';
  const lower = `${code} ${msg}`.toLowerCase();

  if (lower.includes('disallowed_useragent') || isInAppBrowser()) {
    return 'Google blocks login inside WhatsApp, Instagram, or other in-app browsers. Please open this link directly in Chrome or Safari and try again.';
  }
  if (lower.includes('missing initial state') || code === 'auth/missing-initial-state') {
    return 'Mobile browser blocked cross-site sign-in storage (common in Safari Private / Prevent Cross-Site Tracking mode). Please disable "Prevent Cross-Site Tracking" in Safari settings or open in mobile Chrome.';
  }
  if (code === 'auth/unauthorized-domain') {
    return `Domain "${typeof window !== 'undefined' ? window.location.hostname : ''}" is not authorized in Firebase Authentication → Authorized Domains.`;
  }
  if (code === 'auth/popup-blocked') {
    return 'Mobile browser blocked the Google popup. Please tap "Mobile Redirect Connect" (or allow popups for this site).';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in window closed before completing authorization. On mobile browsers, please use the "Mobile Redirect Connect" button.';
  }
  return msg;
}

/**
 * Initiates a full-page Google OAuth redirect for mobile browsers where popups are blocked or unreliable.
 */
export async function authorizeGoogleWorkspaceRedirect(
  loginHint?: string,
  returnTab?: string
): Promise<never> {
  if (isInAppBrowser()) {
    throw new Error(
      'Google does not allow sign-in inside in-app browsers (WhatsApp/Instagram). Please open this URL in Chrome or Safari first.'
    );
  }
  if (isInsideIframe()) {
    throw new Error(
      'Mobile Redirect login must be used in a top-level browser tab (not inside an embedded preview iframe).'
    );
  }

  const provider = createWorkspaceGoogleProvider(loginHint);
  savePendingOAuthFlow({
    mode: 'workspace',
    returnTab,
    startedAt: Date.now()
  });

  await signInWithRedirect(auth, provider);
  throw new WorkspaceRedirectStartedError();
}

/**
 * Prompts Google Sign-In popup requesting Gmail send, Google Slides, Google Sheets, and Google Drive read permissions,
 * keeping the resulting OAuth access token strictly in memory.
 * On mobile browsers where popups are blocked or closed prematurely, automatically falls back to signInWithRedirect.
 */
export async function authorizeGoogleWorkspacePopup(
  loginHint?: string,
  options?: { allowRedirectFallback?: boolean; returnTab?: string }
): Promise<{ accessToken: string; email: string }> {
  if (isInAppBrowser()) {
    throw new Error(
      'Google blocks OAuth inside WhatsApp, Instagram, or other in-app browsers. Please tap Share / ⋮ and choose "Open in Chrome" or "Open in Safari".'
    );
  }

  const provider = createWorkspaceGoogleProvider(loginHint);
  markWorkspaceAuthFlowActive(true);

  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;
    const email = (result.user?.email || '').toLowerCase().trim();

    if (!accessToken) {
      throw new Error(
        'Google authorization completed, but no Workspace access token was returned. Please try again and allow Gmail, Drive, and Sheets access.'
      );
    }

    setWorkspaceAuthToken(accessToken, email);
    return { accessToken, email };
  } catch (err: any) {
    if (options?.allowRedirectFallback !== false && shouldFallbackToRedirect(err)) {
      await authorizeGoogleWorkspaceRedirect(loginHint, options?.returnTab);
    }
    throw new Error(formatMobileOAuthError(err));
  } finally {
    markWorkspaceAuthFlowActive(false);
  }
}
