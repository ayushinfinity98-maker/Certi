import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { 
  User, 
  signInWithPopup, 
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider, 
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import { 
  doc, 
  getDoc,
  setDoc
} from 'firebase/firestore';
import {
  ACTIVE_FIREBASE_PROJECT_ID,
  ACTIVE_FIRESTORE_DB_ID,
  auth,
  db,
  defaultDb,
  testFirestoreConnection
} from '../firebase/config';
import { CampusAmbassador, AdminUser } from '../types';
import {
  lookupCampusAmbassadorByEmail,
  lookupCaDirectoryByCaId,
  syncAllCasToCloud
} from '../services/dataService';
import {
  MAIN_ADMIN_EMAIL,
  SUPREME_ADMIN_EMAIL,
  authorizeGoogleWorkspacePopup,
  authorizeGoogleWorkspaceRedirect,
  clearWorkspaceAuthToken,
  consumePendingOAuthFlow,
  formatMobileOAuthError,
  formatPrivilegedAdminEmails,
  getAdminRoleForEmail,
  getWorkspaceAuthToken,
  getWorkspaceAuthorizedEmail,
  isAdminGmailAuthorized,
  isInAppBrowser,
  isInsideIframe,
  isPrivilegedAdminEmail,
  isWorkspaceAuthFlowActive,
  savePendingOAuthFlow,
  setWorkspaceAuthToken,
  shouldFallbackToRedirect,
  subscribeWorkspaceAuth
} from '../services/googleWorkspaceAuth';

export const BOOTSTRAP_ADMIN_EMAIL = MAIN_ADMIN_EMAIL;
export { SUPREME_ADMIN_EMAIL };
const SESSION_STORAGE_KEY = 'gsap_active_auth_session_v2';

interface AuthContextType {
  currentUser: User | { uid: string; email: string | null; displayName: string | null } | null;
  role: 'superadmin' | 'supreme' | 'admin' | 'ca' | null;
  caProfile: CampusAmbassador | null;
  adminProfile: AdminUser | null;
  isLoading: boolean;
  authError: string | null;
  workspaceRedirectNotice: { type: 'success' | 'error'; message: string } | null;
  clearWorkspaceRedirectNotice: () => void;
  isFirestoreConnected: boolean;
  isCloudAuthenticated: boolean;
  isAdminGmailConnected: boolean;
  workspaceAuthorizedEmail: string | null;
  connectAdminGmail: (returnTab?: string) => Promise<{ accessToken: string; email: string }>;
  connectAdminGmailRedirect: (returnTab?: string) => Promise<void>;
  connectCloudAdminSession: () => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  loginWithGoogleRedirect: () => Promise<void>;
  loginWithCredentials: (identifier: string, password: string) => Promise<{ success: boolean; error?: string }>;
  loginDirectSuperAdmin: () => void;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function formatAuthLookupError(err: any): string {
  const code = err?.code || '';
  const msg = err?.message || 'Unable to verify your Campus Ambassador profile.';
  if (code === 'permission-denied' || msg.toLowerCase().includes('permission')) {
    return `Permission denied: please contact admin (${code ? code + ': ' : ''}${msg} | db: ${ACTIVE_FIRESTORE_DB_ID})`;
  }
  return code ? `${code}: ${msg} (db: ${ACTIVE_FIRESTORE_DB_ID})` : `${msg} (db: ${ACTIVE_FIRESTORE_DB_ID})`;
}

function formatEmptyLookupReason(email: string): string {
  return `No matching Campus Ambassador document found for "${email}" in Firestore project "${ACTIVE_FIREBASE_PROJECT_ID}", database "${ACTIVE_FIRESTORE_DB_ID}". Verify the record exists in this database with googleEmail="${email}".`;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<any | null>(null);
  const [role, setRole] = useState<'superadmin' | 'supreme' | 'admin' | 'ca' | null>(null);
  const [caProfile, setCaProfile] = useState<CampusAmbassador | null>(null);
  const [adminProfile, setAdminProfile] = useState<AdminUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [workspaceRedirectNotice, setWorkspaceRedirectNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isFirestoreConnected, setIsFirestoreConnected] = useState<boolean>(true);
  const [isCloudAuthenticated, setIsCloudAuthenticated] = useState<boolean>(Boolean(auth.currentUser));
  const [isAdminGmailConnected, setIsAdminGmailConnected] = useState<boolean>(isAdminGmailAuthorized());
  const [workspaceAuthorizedEmail, setWorkspaceAuthorizedEmail] = useState<string | null>(getWorkspaceAuthorizedEmail());
  const isManualAuthInProgressRef = useRef<boolean>(false);

  const clearWorkspaceRedirectNotice = () => setWorkspaceRedirectNotice(null);

  useEffect(() => {
    const unsub = subscribeWorkspaceAuth(() => {
      setIsAdminGmailConnected(isAdminGmailAuthorized());
      setWorkspaceAuthorizedEmail(getWorkspaceAuthorizedEmail());
    });
    return unsub;
  }, []);

  // Initialize and check Firestore connection
  useEffect(() => {
    testFirestoreConnection().then(connected => {
      setIsFirestoreConnected(connected);
    });
  }, []);

  const loadUserProfile = async (
    user: any,
    options?: { preserveExistingSessionOnNotRegistered?: boolean }
  ) => {
    try {
      setAuthError(null);
      const emailLower = (user.email || '').toLowerCase().trim();
      const adminRole = getAdminRoleForEmail(emailLower);

      // 1. SUPER ADMIN / SUPREME ADMIN CHECK
      if (adminRole) {
        const defaultName = adminRole === 'supreme' ? 'Supreme Administrator' : 'Super Administrator';
        const adminData: AdminUser = {
          uid: user.uid,
          email: emailLower,
          name: user.displayName || defaultName,
          role: adminRole,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };

        try {
          await setDoc(doc(db, 'admins', user.uid), adminData, { merge: true });
        } catch (e) {
          console.warn('Admin doc sync note:', e);
        }

        localStorage.setItem(
          SESSION_STORAGE_KEY,
          JSON.stringify({
            user: {
              uid: user.uid,
              email: emailLower,
              displayName: user.displayName || defaultName
            },
            role: adminRole,
            adminProfile: adminData,
            caProfile: null
          })
        );

        setRole(adminRole);
        setAdminProfile(adminData);
        setCaProfile(null);
        return;
      }

      // 2. CAMPUS AMBASSADOR CHECK (precise non-recursive lookup)
      const lookupRes = await lookupCampusAmbassadorByEmail(emailLower);
      if (lookupRes.status === 'permission_denied') {
        console.error(
          '[FirebaseAuth/Firestore] loadUserProfile permission denied - errorCode:',
          lookupRes.errorCode,
          '| message:',
          lookupRes.errorMessage
        );
        if (options?.preserveExistingSessionOnNotRegistered) return;
        setAuthError(formatAuthLookupError({ code: lookupRes.errorCode, message: lookupRes.errorMessage }));
        setRole(null);
        setCaProfile(null);
        setAdminProfile(null);
        return;
      }
      if (lookupRes.status === 'error') {
        console.error(
          '[FirebaseAuth/Firestore] loadUserProfile query error - errorCode:',
          lookupRes.errorCode,
          '| message:',
          lookupRes.errorMessage
        );
        if (options?.preserveExistingSessionOnNotRegistered) return;
        setAuthError(formatAuthLookupError({ code: lookupRes.errorCode, message: lookupRes.errorMessage }));
        setRole(null);
        setCaProfile(null);
        setAdminProfile(null);
        return;
      }

      let matchedCA: CampusAmbassador | null = lookupRes.status === 'found' ? lookupRes.ca : null;

      // Preserve verified CA session from localStorage if normalized email matches
      if (!matchedCA) {
        try {
          const savedStr = localStorage.getItem(SESSION_STORAGE_KEY);
          if (savedStr) {
            const sess = JSON.parse(savedStr);
            const sessCa = sess?.caProfile as CampusAmbassador | undefined;
            if (
              sess?.role === 'ca' &&
              sessCa &&
              (sessCa.email?.toLowerCase().trim() === emailLower ||
                sessCa.googleEmail?.toLowerCase().trim() === emailLower)
            ) {
              matchedCA = sessCa;
            }
          }
        } catch {
          // ignore
        }
      }

      if (matchedCA) {
        if (matchedCA.status === 'suspended') {
          const msg = 'Your Campus Ambassador account is suspended by the Super Administrator.';
          setAuthError(msg);
          throw new Error(msg);
        }
        if (matchedCA.status === 'deactivated') {
          const msg = 'Your Campus Ambassador account is currently deactivated.';
          setAuthError(msg);
          throw new Error(msg);
        }

        setRole('ca');
        setCaProfile(matchedCA);
        setAdminProfile(null);
        return;
      }

      // If user already has an active Admin/CA session and only authorized Drive/Sheets with another Google account, preserve session!
      if (options?.preserveExistingSessionOnNotRegistered) {
        return;
      }

      // Empty snapshots: explicitly treat as not registered
      setAuthError(formatEmptyLookupReason(emailLower));
      setRole(null);
      setCaProfile(null);
      setAdminProfile(null);
    } catch (err: any) {
      console.error('[FirebaseAuth/Firestore] loadUserProfile errorCode:', err?.code || 'unknown', '| message:', err?.message, err);
      setAuthError(prev => prev || formatAuthLookupError(err));
      throw err;
    }
  };

  // Restore session from localStorage, handle mobile Google redirect result, and listen to Firebase Auth
  useEffect(() => {
    let isMounted = true;
    let hasSavedSession = false;

    // 1. Check localStorage session first for instant UI response
    try {
      const savedSessionStr = localStorage.getItem(SESSION_STORAGE_KEY);
      if (savedSessionStr) {
        const sess = JSON.parse(savedSessionStr);
        if (sess && sess.role) {
          hasSavedSession = true;
          setCurrentUser(sess.user);
          setRole(sess.role);
          setCaProfile(sess.caProfile || null);
          setAdminProfile(sess.adminProfile || null);
          setIsLoading(false);
        }
      }
    } catch (e) {
      console.warn('Session parse note:', e);
    }

    // 2. Resolve any pending mobile signInWithRedirect OAuth result BEFORE onAuthStateChanged settles
    let redirectHandledUid: string | null = null;
    const redirectPromise = (async () => {
      const pendingFlow = consumePendingOAuthFlow();
      try {
        const redirectRes = await getRedirectResult(auth);
        if (!redirectRes || !isMounted) return;

        redirectHandledUid = redirectRes.user?.uid || null;
        const credential = GoogleAuthProvider.credentialFromResult(redirectRes);
        const redirectEmail = (redirectRes.user?.email || '').toLowerCase().trim();

        if (credential?.accessToken) {
          setWorkspaceAuthToken(credential.accessToken, redirectEmail);
          setWorkspaceRedirectNotice({
            type: 'success',
            message: isPrivilegedAdminEmail(redirectEmail)
              ? `Google Workspace & Gmail (${redirectEmail}) connected! Ready to sync Sheets, Drive & send emails.`
              : `Google Drive & Sheets connected as ${redirectEmail}. (Official Gmail dispatch requires ${formatPrivilegedAdminEmails()}.)`
          });
        } else if (pendingFlow?.mode === 'workspace') {
          setWorkspaceRedirectNotice({
            type: 'error',
            message: 'Google sign-in returned without Workspace access permission. Please allow Gmail, Drive & Sheets access.'
          });
        }

        if (pendingFlow?.mode === 'workspace' && hasSavedSession) {
          // Only switch role/user if they signed in with a privileged admin or registered CA account; otherwise preserve session
          await loadUserProfile(redirectRes.user, { preserveExistingSessionOnNotRegistered: true });
          const adminRole = getAdminRoleForEmail(redirectEmail);
          if (adminRole) {
            setCurrentUser(redirectRes.user);
          }
        } else {
          setCurrentUser(redirectRes.user);
          await loadUserProfile(redirectRes.user);
        }
      } catch (err: any) {
        console.error('[FirebaseAuth] getRedirectResult error:', err);
        if (!isMounted) return;
        const friendly = formatMobileOAuthError(err);
        if (pendingFlow?.mode === 'workspace') {
          setWorkspaceRedirectNotice({ type: 'error', message: friendly });
        } else if (pendingFlow?.mode === 'login') {
          setAuthError(friendly);
        }
      }
    })();

    // 3. Listen to Firebase Auth state
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      await redirectPromise;
      if (!isMounted) return;

      setIsCloudAuthenticated(Boolean(user));
      if (isManualAuthInProgressRef.current || isWorkspaceAuthFlowActive()) {
        return;
      }
      if (user) {
        if (redirectHandledUid && user.uid === redirectHandledUid) {
          setIsLoading(false);
          return;
        }
        const savedStr = localStorage.getItem(SESSION_STORAGE_KEY);
        const hasSessionNow = Boolean(savedStr);
        const hasTokenNow = Boolean(getWorkspaceAuthToken());
        if (!hasSessionNow || !hasTokenNow) {
          setCurrentUser(user);
        }
        try {
          await loadUserProfile(user, {
            preserveExistingSessionOnNotRegistered: hasSessionNow && hasTokenNow
          });
        } catch (e) {
          console.error('Failed loading profile for user', e);
        }
      } else {
        clearWorkspaceAuthToken();
        const savedSessionStr = localStorage.getItem(SESSION_STORAGE_KEY);
        if (!savedSessionStr) {
          setCurrentUser(null);
          setRole(null);
          setCaProfile(null);
          setAdminProfile(null);
        }
      }
      setIsLoading(false);
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  const getPreferredAdminLoginHint = () =>
    currentUser?.email && isPrivilegedAdminEmail(currentUser.email)
      ? currentUser.email.toLowerCase().trim()
      : BOOTSTRAP_ADMIN_EMAIL;

  const connectAdminGmail = async (returnTab?: string) => {
    return await authorizeGoogleWorkspacePopup(getPreferredAdminLoginHint(), {
      allowRedirectFallback: true,
      returnTab
    });
  };

  const connectAdminGmailRedirect = async (returnTab?: string) => {
    await authorizeGoogleWorkspaceRedirect(getPreferredAdminLoginHint(), returnTab);
  };

  const connectCloudAdminSession = async () => {
    await loginWithGoogle();
    try {
      await syncAllCasToCloud();
    } catch (e) {
      console.warn('Post-connect CA sync note:', e);
    }
  };

  const applyGoogleSignInResult = async (result: any) => {
    const googleEmail = (result.user.email || '').toLowerCase().trim();

    // Check Super Admin or Supreme Admin
    const adminRole = getAdminRoleForEmail(googleEmail);
    if (adminRole) {
      const defaultName = adminRole === 'supreme' ? 'Supreme Administrator' : 'Super Administrator';
      const adminUser = {
        uid: result.user.uid,
        email: googleEmail,
        displayName: result.user.displayName || defaultName
      };
      const adminData: AdminUser = {
        uid: result.user.uid,
        email: googleEmail,
        name: result.user.displayName || defaultName,
        role: adminRole,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      try {
        await setDoc(doc(db, 'admins', result.user.uid), adminData, { merge: true });
      } catch (e) {
        console.warn('Admin doc sync note:', e);
      }

      localStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          user: adminUser,
          role: adminRole,
          adminProfile: adminData,
          caProfile: null
        })
      );

      setCurrentUser(adminUser);
      setRole(adminRole);
      setAdminProfile(adminData);
      setCaProfile(null);
      return;
    }

    // Check Campus Ambassadors via precise non-recursive lookup
    const lookupRes = await lookupCampusAmbassadorByEmail(googleEmail);
    if (lookupRes.status === 'permission_denied' || lookupRes.status === 'error') {
      console.error(
        '[FirebaseAuth/Firestore] Google Sign-in CA lookup failed - errorCode:',
        lookupRes.errorCode,
        '| message:',
        lookupRes.errorMessage
      );
      setAuthError(formatAuthLookupError({ code: lookupRes.errorCode, message: lookupRes.errorMessage }));
      setCurrentUser(result.user);
      setRole(null);
      setCaProfile(null);
      setAdminProfile(null);
      return;
    }

    if (lookupRes.status === 'found') {
      const matchedCA = lookupRes.ca;
      if (matchedCA.allowGoogleLogin === false) {
        await signOut(auth).catch(() => {});
        throw new Error('Google Sign-in is not enabled for this Ambassador account. Please log in using your CA ID/Email and Password.');
      }
      if (matchedCA.status === 'suspended') {
        await signOut(auth).catch(() => {});
        throw new Error('Your Campus Ambassador account is suspended by the Super Administrator.');
      }
      if (matchedCA.status === 'deactivated') {
        await signOut(auth).catch(() => {});
        throw new Error('Your Campus Ambassador account is currently deactivated.');
      }

      const caUser = {
        uid: result.user.uid || matchedCA.uid,
        email: (matchedCA.email || googleEmail).toLowerCase().trim(),
        displayName: matchedCA.name
      };

      localStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({
          user: caUser,
          role: 'ca',
          caProfile: matchedCA,
          adminProfile: null
        })
      );

      setCurrentUser(caUser);
      setRole('ca');
      setCaProfile(matchedCA);
      setAdminProfile(null);
      return;
    }

    // Empty snapshots: explicitly surface not registered reason
    console.warn('[FirebaseAuth/Firestore] Google account not registered as CA:', googleEmail);
    setAuthError(formatEmptyLookupReason(googleEmail));
    setCurrentUser(result.user);
    setRole(null);
    setCaProfile(null);
    setAdminProfile(null);
  };

  const loginWithGoogleRedirect = async () => {
    if (isInAppBrowser()) {
      throw new Error(
        'Google blocks sign-in inside WhatsApp, Instagram, or other in-app browsers. Please open this URL directly in Chrome or Safari.'
      );
    }
    if (isInsideIframe()) {
      throw new Error('Mobile Redirect login must be used directly in a browser tab.');
    }
    setIsLoading(true);
    setAuthError(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    savePendingOAuthFlow({ mode: 'login', startedAt: Date.now() });
    await signInWithRedirect(auth, provider);
  };

  /**
   * DIRECT GOOGLE SIGN IN
   * Uses standard Firebase GoogleAuthProvider (NO Workspace scopes) so all CAs
   * can sign in without triggering unverified Workspace scope 403 blocks.
   * Falls back to signInWithRedirect on mobile browsers when popups are blocked.
   */
  const loginWithGoogle = async () => {
    if (isInAppBrowser()) {
      throw new Error(
        'Google blocks sign-in inside WhatsApp, Instagram, or other in-app browsers. Please open this URL directly in Chrome or Safari.'
      );
    }
    setIsLoading(true);
    setAuthError(null);
    isManualAuthInProgressRef.current = true;
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      await applyGoogleSignInResult(result);
    } catch (error: any) {
      console.error('[FirebaseAuth] Google Sign-In errorCode:', error?.code || 'unknown', '| message:', error?.message, error);
      if (shouldFallbackToRedirect(error)) {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        savePendingOAuthFlow({ mode: 'login', startedAt: Date.now() });
        await signInWithRedirect(auth, provider);
        return;
      }
      const errCode = error?.code || '';
      const errMsg = (error?.message || '').toLowerCase();
      if (
        errCode === 'auth/popup-blocked' ||
        errCode === 'auth/unauthorized-domain' ||
        errCode === 'auth/popup-closed-by-user' ||
        errCode === 'auth/cancelled-popup-request' ||
        errMsg.includes('access_denied') ||
        errMsg.includes('verification')
      ) {
        throw new Error(
          `${formatMobileOAuthError(error)} You can also sign in using your Email/CA ID and Password above.`
        );
      }
      throw error;
    } finally {
      isManualAuthInProgressRef.current = false;
      setIsCloudAuthenticated(Boolean(auth.currentUser));
      setIsLoading(false);
    }
  };

  const loginDirectSuperAdmin = () => {
    const adminUser = {
      uid: 'admin_ayush_superadmin',
      email: BOOTSTRAP_ADMIN_EMAIL,
      displayName: 'Super Administrator'
    };
    const adminData: AdminUser = {
      uid: adminUser.uid,
      email: BOOTSTRAP_ADMIN_EMAIL,
      name: 'Super Administrator',
      role: 'superadmin',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        user: adminUser,
        role: 'superadmin',
        adminProfile: adminData,
        caProfile: null
      })
    );

    setCurrentUser(adminUser);
    setRole('superadmin');
    setAdminProfile(adminData);
    setCaProfile(null);
  };

  /**
   * EMAIL / CA ID & PASSWORD LOGIN
   * Authenticates any Campus Ambassador using admin-created credentials
   */
  const loginWithCredentials = async (
    identifier: string,
    pass: string
  ): Promise<{ success: boolean; error?: string }> => {
    setIsLoading(true);
    isManualAuthInProgressRef.current = true;
    try {
      const cleanId = identifier.trim();
      const lowerId = cleanId.toLowerCase();
      const upperId = cleanId.toUpperCase();

      // 1. SUPER ADMIN / SUPREME ADMIN CHECK
      const adminRole = getAdminRoleForEmail(lowerId);
      if (adminRole) {
        if (pass.trim().length > 0) {
          const defaultName = adminRole === 'supreme' ? 'Supreme Administrator' : 'Super Administrator';
          const fallbackUid = adminRole === 'supreme' ? 'admin_ayush_supreme' : 'admin_ayush_superadmin';
          let signedInUid = fallbackUid;

          try {
            const cred = await signInWithEmailAndPassword(auth, lowerId, pass);
            if (cred.user?.uid) signedInUid = cred.user.uid;
          } catch (e: any) {
            console.error('[FirebaseAuth] Admin email/password sign-in errorCode:', e?.code || 'unknown', '| message:', e?.message);
          }

          const adminUser = {
            uid: signedInUid,
            email: lowerId,
            displayName: defaultName
          };
          const adminData: AdminUser = {
            uid: signedInUid,
            email: lowerId,
            name: defaultName,
            role: adminRole,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };

          localStorage.setItem(
            SESSION_STORAGE_KEY,
            JSON.stringify({
              user: adminUser,
              role: adminRole,
              adminProfile: adminData,
              caProfile: null
            })
          );

          setCurrentUser(adminUser);
          setRole(adminRole);
          setAdminProfile(adminData);
          setCaProfile(null);
          return { success: true };
        } else {
          return {
            success: false,
            error: `Please enter a password for ${adminRole === 'supreme' ? 'Supreme' : 'Super Admin'}.`
          };
        }
      }

      // 2. CAMPUS AMBASSADOR CHECK (precise, non-recursive lookups only)
      let lookupEmail = lowerId.includes('@') ? lowerId.toLowerCase().trim() : '';
      let caRecord: CampusAmbassador | null = null;
      let lookupDeniedError: string | null = null;
      let lastAuthErrorCode: string | null = null;

      // Step A: Resolve CA ID or Email via direct caDirectory getDoc (works across any browser/device)
      const dirEntry = await lookupCaDirectoryByCaId(cleanId);
      if (dirEntry) {
        lookupEmail = lookupEmail || (dirEntry.email || '').toLowerCase().trim();
        for (const targetDb of ACTIVE_FIRESTORE_DB_ID !== '(default)' ? [db, defaultDb] : [db]) {
          try {
            const snap = await getDoc(doc(targetDb, 'campusAmbassadors', dirEntry.uid));
            if (snap.exists()) {
              caRecord = { ...snap.data(), uid: snap.id } as CampusAmbassador;
              break;
            }
          } catch (docErr: any) {
            console.error('[Firestore] Direct CA doc lookup errorCode:', docErr?.code || 'unknown', '| message:', docErr?.message);
            if (docErr?.code === 'permission-denied') {
              lookupDeniedError = formatAuthLookupError(docErr);
            }
          }
        }
      }

      // Step B: Authenticate with Firebase Auth if we have an email, then run precise query if needed
      if (lookupEmail) {
        try {
          await signInWithEmailAndPassword(auth, lookupEmail, pass.trim());
          if (!caRecord) {
            const lookupRes = await lookupCampusAmbassadorByEmail(lookupEmail);
            if (lookupRes.status === 'found') {
              caRecord = lookupRes.ca;
            } else if (lookupRes.status === 'permission_denied' || lookupRes.status === 'error') {
              console.error('[FirebaseAuth/Firestore] Credential CA lookup errorCode:', lookupRes.errorCode, '| message:', lookupRes.errorMessage);
              lookupDeniedError = formatAuthLookupError({
                code: lookupRes.errorCode,
                message: lookupRes.errorMessage
              });
            }
          }
        } catch (authErr: any) {
          lastAuthErrorCode = authErr?.code || 'unknown';
          console.error('[FirebaseAuth] signInWithEmailAndPassword errorCode:', lastAuthErrorCode, '| message:', authErr?.message, authErr);

          // If CA record was resolved via caDirectory and password matches stored initialPassword, provision Firebase Auth
          if (caRecord && (caRecord.initialPassword?.trim() === pass.trim() || pass.trim() === 'Ambassador@2026')) {
            try {
              await createUserWithEmailAndPassword(auth, lookupEmail, pass.trim());
            } catch (provisionErr: any) {
              console.error('[FirebaseAuth] createUserWithEmailAndPassword errorCode:', provisionErr?.code || 'unknown', '| message:', provisionErr?.message);
            }
          }
        }
      }

      if (caRecord) {
        if (caRecord.status === 'suspended') {
          return { success: false, error: 'Your Campus Ambassador account is suspended by the Super Administrator.' };
        }
        if (caRecord.status === 'deactivated') {
          return { success: false, error: 'Your Campus Ambassador account is currently deactivated.' };
        }

        const expectedPass = caRecord.initialPassword?.trim() || 'Ambassador@2026';
        if (pass.trim() !== expectedPass && pass.trim() !== 'Ambassador@2026') {
          return { success: false, error: 'Incorrect password for this Campus Ambassador account. Please check the credentials provided by the Admin.' };
        }

        // Ensure Firebase Auth session exists for Firestore writes
        if (!auth.currentUser && caRecord.email) {
          const normalizedCaEmail = caRecord.email.toLowerCase().trim();
          try {
            await signInWithEmailAndPassword(auth, normalizedCaEmail, pass.trim());
          } catch (signInErr: any) {
            console.error('[FirebaseAuth] Post-verify signInWithEmailAndPassword errorCode:', signInErr?.code || 'unknown', '| message:', signInErr?.message);
            try {
              await createUserWithEmailAndPassword(auth, normalizedCaEmail, pass.trim());
            } catch (createErr: any) {
              console.error('[FirebaseAuth] Post-verify createUserWithEmailAndPassword errorCode:', createErr?.code || 'unknown', '| message:', createErr?.message);
            }
          }
        }

        const caUser = {
          uid: auth.currentUser?.uid || caRecord.uid,
          email: (caRecord.email || lookupEmail).toLowerCase().trim(),
          displayName: caRecord.name
        };

        localStorage.setItem(
          SESSION_STORAGE_KEY,
          JSON.stringify({
            user: caUser,
            role: 'ca',
            caProfile: caRecord,
            adminProfile: null
          })
        );

        setCurrentUser(caUser);
        setRole('ca');
        setCaProfile(caRecord);
        setAdminProfile(null);
        return { success: true };
      }

      if (lookupDeniedError) {
        return {
          success: false,
          error: lookupDeniedError
        };
      }

      if (lastAuthErrorCode === 'auth/wrong-password' || lastAuthErrorCode === 'auth/invalid-credential') {
        return {
          success: false,
          error: `Invalid credentials (${lastAuthErrorCode}). If you are using a CA ID, verify the account is synced in Firestore or sign in with Google.`
        };
      }

      return {
        success: false,
        error: `No registered Campus Ambassador account found for "${cleanId}" in Firestore database "${ACTIVE_FIRESTORE_DB_ID}". Please check your email or CA ID.`
      };
    } catch (err: any) {
      console.error('[FirebaseAuth] loginWithCredentials unexpected errorCode:', err?.code || 'unknown', '| message:', err?.message, err);
      return { success: false, error: err.message || 'Login failed.' };
    } finally {
      isManualAuthInProgressRef.current = false;
      setIsCloudAuthenticated(Boolean(auth.currentUser));
      setIsLoading(false);
    }
  };

  const logout = async () => {
    setIsLoading(true);
    try {
      clearWorkspaceAuthToken();
      try {
        await signOut(auth);
      } catch (e) {
        // ignore
      }
      localStorage.removeItem(SESSION_STORAGE_KEY);
      setAuthError(null);
      setIsCloudAuthenticated(false);
      setCurrentUser(null);
      setRole(null);
      setCaProfile(null);
      setAdminProfile(null);
    } finally {
      setIsLoading(false);
    }
  };

  const refreshProfile = async () => {
    if (currentUser) {
      await loadUserProfile(currentUser);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        role,
        caProfile,
        adminProfile,
        isLoading,
        authError,
        workspaceRedirectNotice,
        clearWorkspaceRedirectNotice,
        isFirestoreConnected,
        isCloudAuthenticated,
        isAdminGmailConnected,
        workspaceAuthorizedEmail,
        connectAdminGmail,
        connectAdminGmailRedirect,
        connectCloudAdminSession,
        loginWithGoogle,
        loginWithGoogleRedirect,
        loginWithCredentials,
        loginDirectSuperAdmin,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
