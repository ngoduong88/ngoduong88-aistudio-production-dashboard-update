import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
];
export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

// Explicitly persist Firebase user login state across page reloads
void setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('Auth persistence warning:', err);
});

function createGoogleProvider(options?: {
  forceAccountSelect?: boolean;
  loginHint?: string | null;
  requestSheetsScope?: boolean;
  requestDriveScope?: boolean;
}) {
  const provider = new GoogleAuthProvider();
  // Only request sensitive spreadsheets.readonly / drive.readonly scopes when explicitly requested
  // (e.g. Admin direct sync or Admin AOI Drive test) so regular viewers don't hit the 100-user OAuth cap.
  if (options?.requestSheetsScope) {
    SCOPES.forEach((scope) => provider.addScope(scope));
  }
  if (options?.requestDriveScope) {
    provider.addScope(DRIVE_READONLY_SCOPE);
  }

  const customParams: Record<string, string> = {};
  if (options?.forceAccountSelect) {
    customParams.prompt = 'select_account';
  } else if (options?.loginHint) {
    customParams.login_hint = options.loginHint;
  } else {
    customParams.prompt = 'select_account';
  }

  provider.setCustomParameters(customParams);
  return provider;
}

// Flag to indicate if we are in the middle of a sign-in flow.
let isSigningIn = false;
// Cache the access token in memory ONLY (never in localStorage or sessionStorage).
let cachedAccessToken: string | null = null;

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void,
  onNeedsTokenRefresh?: (user: User) => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        if (onNeedsTokenRefresh) {
          onNeedsTokenRefresh(user);
        } else if (onAuthFailure) {
          onAuthFailure();
        }
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

// Must be called from a direct user interaction (button click)
export const googleSignIn = async (
  forceAccountSelect = true,
  loginHintOverride?: string | null,
  requestSheetsScope = false
): Promise<{
  user: User;
  accessToken: string | null;
} | null> => {
  try {
    isSigningIn = true;
    const hintEmail = loginHintOverride || auth.currentUser?.email || null;
    const provider = createGoogleProvider({
      forceAccountSelect,
      loginHint: !forceAccountSelect ? hintEmail : null,
      requestSheetsScope,
    });
    const result = await signInWithPopup(auth, provider);

    if (requestSheetsScope) {
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Could not obtain Google Sheets access permission.');
      }
      cachedAccessToken = credential.accessToken;
      return { user: result.user, accessToken: cachedAccessToken };
    }

    cachedAccessToken = null;
    return { user: result.user, accessToken: null };
  } catch (error: any) {
    console.error('Google sign-in error:', error);
    throw error;
  } finally {
    isSigningIn = false;
  }
};

export const clearCachedAccessToken = () => {
  cachedAccessToken = null;
};

/**
 * Admin-only popup authorization for reading Google Drive AOI images/folders.
 * Never called during standard viewer sign-in.
 */
export const authorizeAdminDriveAccess = async (
  loginHintOverride?: string | null
): Promise<string> => {
  try {
    isSigningIn = true;
    const hintEmail = loginHintOverride || auth.currentUser?.email || null;
    const provider = createGoogleProvider({
      forceAccountSelect: false,
      loginHint: hintEmail,
      requestSheetsScope: true,
      requestDriveScope: true,
    });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive read permission.');
    }
    cachedAccessToken = credential.accessToken;
    return credential.accessToken;
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const getCurrentGoogleUser = (): User | null => {
  return auth.currentUser;
};

export const logoutGoogle = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};
