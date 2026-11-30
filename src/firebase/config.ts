import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  CACHE_SIZE_UNLIMITED,
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  onSnapshotsInSync,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  waitForPendingWrites,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { PersistenceMode } from '../utils/syncStatus';

const app = initializeApp(firebaseConfig);

interface FirestoreInitResult {
  db: Firestore;
  persistenceMode: PersistenceMode;
}

function createFirestoreInstance(): FirestoreInitResult {
  // Primary: Multi-tab IndexedDB persistent cache with unlimited cache size
  try {
    const instance = initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          cacheSizeBytes: CACHE_SIZE_UNLIMITED,
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
    return { db: instance, persistenceMode: 'multi-tab' };
  } catch {
    // Fallback 1: Single-tab IndexedDB persistent cache
    try {
      const instance = initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            cacheSizeBytes: CACHE_SIZE_UNLIMITED,
            tabManager: persistentSingleTabManager({ forceOwnership: false }),
          }),
        },
        firebaseConfig.firestoreDatabaseId
      );
      return { db: instance, persistenceMode: 'single-tab' };
    } catch {
      // Fallback 2: Default Firestore instance (memory cache)
      return {
        db: getFirestore(app, firebaseConfig.firestoreDatabaseId),
        persistenceMode: 'memory',
      };
    }
  }
}

const firestoreInit = createFirestoreInstance();
export const db = firestoreInit.db;
export const persistenceMode: PersistenceMode = firestoreInit.persistenceMode;

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAPPED_BOSS_EMAIL = 'kazimuntasirh@gmail.com';

export function waitForFirestoreSync(): Promise<void> {
  return waitForPendingWrites(db);
}

export function subscribeSnapshotsInSync(callback: () => void): () => void {
  return onSnapshotsInSync(db, callback);
}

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
