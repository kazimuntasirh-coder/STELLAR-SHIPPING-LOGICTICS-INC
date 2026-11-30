import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_BOSS_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  persistenceMode,
  subscribeSnapshotsInSync,
  waitForFirestoreSync,
} from '../firebase/config';
import {
  SCHEMA_LIMITS,
  type AuthorizedUserRecord,
  type BranchId,
  type BranchScope,
  type CashTransaction,
  type TransactionInput,
  type UserRole,
} from '../types/cashbook';
import {
  canUserAccessBranch,
  emailToKey,
  getAllowedScopeForRole,
  MAX_TOTAL_ADMINS,
  sortTransactionsNewestFirst,
  validateAdminBatchInput,
  validateAuthorizedUserInput,
  validateTransactionInput,
  type AdminDraftInput,
} from '../utils/ledger';
import {
  countPendingTransactions,
  deriveSyncViewModel,
  type PersistenceMode,
  type SyncViewModel,
} from '../utils/syncStatus';
import { PREVIEW_AUTHORIZED_USERS, PREVIEW_TRANSACTIONS } from '../data/previewSeed';

export type AccessStatus = 'loading' | 'unauthenticated' | 'authorized' | 'unauthorized';

export interface ActiveProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  role: UserRole;
}

interface CashbookContextValue {
  accessStatus: AccessStatus;
  authUser: { uid: string; email: string; displayName: string; photoURL: string | null } | null;
  profile: ActiveProfile | null;
  transactions: CashTransaction[];
  authorizedUsers: AuthorizedUserRecord[];
  loadingData: boolean;
  isOnline: boolean;
  hasPendingWrites: boolean;
  fromCache: boolean;
  persistenceMode: PersistenceMode;
  syncStatus: SyncViewModel;
  dismissReconnectedBanner: () => void;
  activeScope: BranchScope;
  setActiveScope: (scope: BranchScope) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  addTransaction: (input: TransactionInput) => Promise<void>;
  importTransactionsBatch: (inputs: TransactionInput[]) => Promise<{ importedCount: number }>;
  getAuthIdToken: () => Promise<string | null>;
  updateTransaction: (id: string, input: TransactionInput) => Promise<void>;
  deleteTransaction: (id: string) => Promise<void>;
  upsertAuthorizedUser: (email: string, displayName: string, role: UserRole) => Promise<void>;
  addAdminsBatch: (
    rows: AdminDraftInput[]
  ) => Promise<{ addedCount: number; promotedCount: number }>;
  updateAuthorizedUserRole: (
    emailKey: string,
    role: UserRole,
    displayName: string
  ) => Promise<void>;
  revokeAuthorizedUser: (emailKey: string) => Promise<void>;
  fatalError: Error | null;
}

const CashbookContext = createContext<CashbookContextValue | null>(null);

function tsToMs(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (value && typeof value === 'object' && 'toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function getPreviewParams(): { isPreview: boolean; role: UserRole } {
  if (typeof window === 'undefined') return { isPreview: false, role: 'boss' };
  const params = new URLSearchParams(window.location.search);
  const isPreview = params.get('autostart') === '1';
  const roleParam = params.get('role');
  const role: UserRole =
    roleParam === 'dhaka_staff' || roleParam === 'chittagong_staff' || roleParam === 'boss'
      ? roleParam
      : 'boss';
  return { isPreview, role };
}

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  const stored =
    window.localStorage.getItem('stellar-shipping-theme') ||
    window.localStorage.getItem('bengalledger-theme');
  if (stored === 'dark' || stored === 'light') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function CashbookProvider({ children }: { children: React.ReactNode }) {
  const previewConfig = useMemo(() => getPreviewParams(), []);

  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [hasPendingWrites, setHasPendingWrites] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [justReconnected, setJustReconnected] = useState(false);
  const wasOfflineOrPendingRef = useRef(false);
  const reconnectedTimerRef = useRef<number | null>(null);

  const [accessStatus, setAccessStatus] = useState<AccessStatus>(
    previewConfig.isPreview ? 'authorized' : 'loading'
  );
  const [authUser, setAuthUser] = useState<CashbookContextValue['authUser']>(() =>
    previewConfig.isPreview
      ? {
          uid:
            previewConfig.role === 'dhaka_staff'
              ? 'preview-dhk-uid'
              : previewConfig.role === 'chittagong_staff'
                ? 'preview-ctg-uid'
                : 'preview-boss-uid',
          email:
            previewConfig.role === 'dhaka_staff'
              ? 'tariqul.dhaka@stellarshipping.com'
              : previewConfig.role === 'chittagong_staff'
                ? 'farhana.ctg@stellarshipping.com'
                : 'kazimuntasirh@gmail.com',
          displayName:
            previewConfig.role === 'dhaka_staff'
              ? 'Tariqul Islam'
              : previewConfig.role === 'chittagong_staff'
                ? 'Farhana Akter'
                : 'Kazi Muntasir',
          photoURL: null,
        }
      : null
  );
  const [profile, setProfile] = useState<ActiveProfile | null>(() =>
    previewConfig.isPreview
      ? {
          uid:
            previewConfig.role === 'dhaka_staff'
              ? 'preview-dhk-uid'
              : previewConfig.role === 'chittagong_staff'
                ? 'preview-ctg-uid'
                : 'preview-boss-uid',
          email:
            previewConfig.role === 'dhaka_staff'
              ? 'tariqul.dhaka@stellarshipping.com'
              : previewConfig.role === 'chittagong_staff'
                ? 'farhana.ctg@stellarshipping.com'
                : 'kazimuntasirh@gmail.com',
          displayName:
            previewConfig.role === 'dhaka_staff'
              ? 'Tariqul Islam'
              : previewConfig.role === 'chittagong_staff'
                ? 'Farhana Akter'
                : 'Kazi Muntasir',
          photoURL: null,
          role: previewConfig.role,
        }
      : null
  );
  const [transactions, setTransactions] = useState<CashTransaction[]>(() =>
    previewConfig.isPreview
      ? PREVIEW_TRANSACTIONS.filter((t) => canUserAccessBranch(previewConfig.role, t.branch))
      : []
  );
  const [authorizedUsers, setAuthorizedUsers] = useState<AuthorizedUserRecord[]>(() =>
    previewConfig.isPreview && previewConfig.role === 'boss' ? PREVIEW_AUTHORIZED_USERS : []
  );
  const [loadingData, setLoadingData] = useState<boolean>(!previewConfig.isPreview);
  const [activeScope, setActiveScopeState] = useState<BranchScope>(() =>
    previewConfig.isPreview ? getAllowedScopeForRole(previewConfig.role) : 'all'
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('stellar-shipping-theme', theme);
    } catch {
      // Ignore storage errors in restricted iframes
    }
  }, [theme]);

  const dismissReconnectedBanner = useCallback(() => {
    setJustReconnected(false);
    if (reconnectedTimerRef.current !== null) {
      window.clearTimeout(reconnectedTimerRef.current);
      reconnectedTimerRef.current = null;
    }
  }, []);

  const triggerReconnectedBanner = useCallback(() => {
    setJustReconnected(true);
    if (reconnectedTimerRef.current !== null) {
      window.clearTimeout(reconnectedTimerRef.current);
    }
    reconnectedTimerRef.current = window.setTimeout(() => {
      setJustReconnected(false);
      reconnectedTimerRef.current = null;
    }, 6000);
  }, []);

  // Track browser online/offline state and flush pending writes automatically on reconnect
  useEffect(() => {
    let previewSyncTimer: number | null = null;

    const onOffline = () => {
      wasOfflineOrPendingRef.current = true;
      setJustReconnected(false);
      setIsOnline(false);
      setFromCache(true);
    };

    const onOnline = () => {
      setIsOnline(true);
      if (previewConfig.isPreview) {
        setTransactions((current) => {
          const hadPending = current.some((t) => t.pendingSync);
          if (hadPending || wasOfflineOrPendingRef.current) {
            if (hadPending) {
              setHasPendingWrites(true);
              previewSyncTimer = window.setTimeout(() => {
                setTransactions((latest) =>
                  latest.map((tx) => (tx.pendingSync ? { ...tx, pendingSync: false } : tx))
                );
                setHasPendingWrites(false);
                setFromCache(false);
                wasOfflineOrPendingRef.current = false;
                triggerReconnectedBanner();
              }, 450);
            } else {
              setFromCache(false);
              wasOfflineOrPendingRef.current = false;
              triggerReconnectedBanner();
            }
          }
          return current;
        });
        return;
      }

      if (wasOfflineOrPendingRef.current) {
        void waitForFirestoreSync()
          .then(() => {
            setHasPendingWrites(false);
            setFromCache(false);
            wasOfflineOrPendingRef.current = false;
            triggerReconnectedBanner();
          })
          .catch(() => {
            // Firestore will retry automatically when connection stabilizes
          });
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    let unsubInSync = () => {};
    if (!previewConfig.isPreview) {
      unsubInSync = subscribeSnapshotsInSync(() => {
        if (navigator.onLine && wasOfflineOrPendingRef.current) {
          void waitForFirestoreSync()
            .then(() => {
              setHasPendingWrites(false);
              setFromCache(false);
              wasOfflineOrPendingRef.current = false;
              triggerReconnectedBanner();
            })
            .catch(() => {
              // Still awaiting network sync
            });
        }
      });
    }

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsubInSync();
      if (previewSyncTimer !== null) window.clearTimeout(previewSyncTimer);
      if (reconnectedTimerRef.current !== null) window.clearTimeout(reconnectedTimerRef.current);
    };
  }, [previewConfig.isPreview, triggerReconnectedBanner]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const setActiveScope = useCallback(
    (scope: BranchScope) => {
      if (!profile) return;
      if (profile.role === 'boss') {
        setActiveScopeState(scope);
      } else {
        setActiveScopeState(getAllowedScopeForRole(profile.role));
      }
    },
    [profile]
  );

  // Resolve authenticated Firebase user against authorizedUsers + automatic first-user Boss bootstrap
  useEffect(() => {
    if (previewConfig.isPreview) return;

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser: User | null) => {
      setAuthError(null);
      if (!firebaseUser || !firebaseUser.email) {
        setAuthUser(null);
        setProfile(null);
        setTransactions([]);
        setAuthorizedUsers([]);
        setLoadingData(false);
        setAccessStatus('unauthenticated');
        return;
      }

      const normalizedEmail = firebaseUser.email.trim().toLowerCase();
      const displayName = (firebaseUser.displayName || normalizedEmail.split('@')[0]).slice(
        0,
        SCHEMA_LIMITS.MAX_DISPLAY_NAME
      );
      setAuthUser({
        uid: firebaseUser.uid,
        email: normalizedEmail,
        displayName,
        photoURL: firebaseUser.photoURL,
      });
      setAccessStatus('loading');

      const myKey = emailToKey(normalizedEmail);
      const myAuthDocRef = doc(db, 'authorizedUsers', myKey);
      const bootstrapRef = doc(db, 'appConfig', 'bootstrap');

      try {
        const mySnap = await getDoc(myAuthDocRef);

        if (mySnap.exists()) {
          const data = mySnap.data();
          const role = data.role as UserRole;
          setProfile({
            uid: firebaseUser.uid,
            email: normalizedEmail,
            displayName: (data.displayName as string) || displayName,
            photoURL: firebaseUser.photoURL,
            role,
          });
          setActiveScopeState(getAllowedScopeForRole(role));
          setAccessStatus('authorized');
          return;
        }

        // Not yet in authorizedUsers -> Check if workspace needs first-user Boss bootstrap
        const bootstrapSnap = await getDoc(bootstrapRef);
        if (!bootstrapSnap.exists()) {
          const batch = writeBatch(db);
          batch.set(bootstrapRef, {
            initialized: true,
            bossUid: firebaseUser.uid,
            createdAt: serverTimestamp(),
          });
          batch.set(myAuthDocRef, {
            email: normalizedEmail,
            displayName,
            role: 'boss',
            addedByUid: firebaseUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await batch.commit();

          setProfile({
            uid: firebaseUser.uid,
            email: normalizedEmail,
            displayName,
            photoURL: firebaseUser.photoURL,
            role: 'boss',
          });
          setActiveScopeState('all');
          setAccessStatus('authorized');
          return;
        }

        // If runtime bootstrapped Boss signs in after workspace exists, ensure their Boss record exists
        if (normalizedEmail === BOOTSTRAPPED_BOSS_EMAIL) {
          await setDoc(myAuthDocRef, {
            email: normalizedEmail,
            displayName,
            role: 'boss',
            addedByUid: firebaseUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setProfile({
            uid: firebaseUser.uid,
            email: normalizedEmail,
            displayName,
            photoURL: firebaseUser.photoURL,
            role: 'boss',
          });
          setActiveScopeState('all');
          setAccessStatus('authorized');
          return;
        }

        // Otherwise, user is authenticated via Google but not yet authorized by the Boss
        setProfile(null);
        setLoadingData(false);
        setAccessStatus('unauthorized');
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.GET, `authorizedUsers/${myKey}`);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    });

    return () => unsubscribeAuth();
  }, [previewConfig.isPreview]);

  // Attach real-time Firestore listeners strictly AFTER auth & authorization are ready
  useEffect(() => {
    if (previewConfig.isPreview) return;
    if (accessStatus !== 'authorized' || !profile) return;

    setLoadingData(true);

    const txRef = collection(db, 'transactions');
    const txQuery =
      profile.role === 'boss'
        ? query(txRef, where('branch', 'in', ['dhaka', 'chittagong']))
        : profile.role === 'dhaka_staff'
          ? query(txRef, where('branch', '==', 'dhaka'))
          : query(txRef, where('branch', '==', 'chittagong'));

    const unsubTransactions = onSnapshot(
      txQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        setHasPendingWrites(snapshot.metadata.hasPendingWrites);
        setFromCache(snapshot.metadata.fromCache);
        if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache) {
          wasOfflineOrPendingRef.current = true;
        }
        const rows: CashTransaction[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            branch: data.branch as BranchId,
            type: data.type,
            amount: Number(data.amount) || 0,
            partyName: String(data.partyName || ''),
            category: data.category,
            paymentMode: data.paymentMode,
            date: String(data.date || ''),
            voucherNo: String(data.voucherNo || ''),
            notes: String(data.notes || ''),
            createdByUid: String(data.createdByUid || ''),
            createdByName: String(data.createdByName || 'Unknown'),
            updatedByUid: String(data.updatedByUid || ''),
            updatedByName: String(data.updatedByName || 'Unknown'),
            createdAtMs: tsToMs(data.createdAt),
            updatedAtMs: tsToMs(data.updatedAt),
            pendingSync: d.metadata.hasPendingWrites,
          };
        });
        setTransactions(sortTransactionsNewestFirst(rows));
        setLoadingData(false);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'transactions');
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    // Watch own role document in real time so role revocation/changes apply synchronously
    const myKey = emailToKey(profile.email);
    const unsubMyRole = onSnapshot(
      doc(db, 'authorizedUsers', myKey),
      (snap) => {
        if (!snap.exists()) {
          if (profile.email !== BOOTSTRAPPED_BOSS_EMAIL) {
            setProfile(null);
            setTransactions([]);
            setAccessStatus('unauthorized');
          }
          return;
        }
        const latestRole = snap.data().role as UserRole;
        const latestName = (snap.data().displayName as string) || profile.displayName;
        if (latestRole !== profile.role || latestName !== profile.displayName) {
          setProfile((prev) => (prev ? { ...prev, role: latestRole, displayName: latestName } : prev));
          setActiveScopeState(getAllowedScopeForRole(latestRole));
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, `authorizedUsers/${myKey}`);
        } catch (wrapped) {
          setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );

    let unsubUsers = () => {};
    if (profile.role === 'boss') {
      const usersQuery = query(
        collection(db, 'authorizedUsers'),
        where('role', 'in', ['boss', 'dhaka_staff', 'chittagong_staff'])
      );
      unsubUsers = onSnapshot(
        usersQuery,
        (snapshot) => {
          const list: AuthorizedUserRecord[] = snapshot.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                email: String(data.email || ''),
                displayName: String(data.displayName || ''),
                role: data.role as UserRole,
                addedByUid: String(data.addedByUid || ''),
                createdAtMs: tsToMs(data.createdAt),
                updatedAtMs: tsToMs(data.updatedAt),
              };
            })
            .sort((a, b) => a.email.localeCompare(b.email));
          setAuthorizedUsers(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, 'authorizedUsers');
          } catch (wrapped) {
            setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        }
      );
    } else {
      setAuthorizedUsers([]);
    }

    return () => {
      unsubTransactions();
      unsubMyRole();
      unsubUsers();
    };
  }, [accessStatus, previewConfig.isPreview, profile?.email, profile?.role]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Sign-in window was closed before completing authentication.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Please allow pop-ups in your browser to sign in with Google.');
      } else {
        setAuthError(error instanceof Error ? error.message : 'Unable to sign in with Google.');
      }
    }
  }, []);

  const signOut = useCallback(async () => {
    if (previewConfig.isPreview) {
      setAccessStatus('unauthenticated');
      setProfile(null);
      return;
    }
    await firebaseSignOut(auth);
  }, [previewConfig.isPreview]);

  const addTransaction = useCallback(
    async (input: TransactionInput) => {
      if (!profile) throw new Error('Not signed in.');
      const validation = validateTransactionInput(input);
      if (!validation.valid) {
        throw new Error(Object.values(validation.errors)[0] || 'Invalid transaction data.');
      }
      if (!canUserAccessBranch(profile.role, input.branch)) {
        throw new Error('You do not have permission to record entries for this branch.');
      }

      const cleanParty = input.partyName.trim().slice(0, SCHEMA_LIMITS.MAX_PARTY_NAME);
      const cleanVoucher = input.voucherNo.trim().slice(0, SCHEMA_LIMITS.MAX_VOUCHER_NO);
      const cleanNotes = input.notes.trim().slice(0, SCHEMA_LIMITS.MAX_NOTES);
      const cleanActorName = (profile.displayName || profile.email).slice(
        0,
        SCHEMA_LIMITS.MAX_DISPLAY_NAME
      );

      if (previewConfig.isPreview) {
        const now = Date.now();
        const offlineWrite = !isOnline;
        const created: CashTransaction = {
          id: `prev-tx-${now}`,
          branch: input.branch,
          type: input.type,
          amount: validation.parsedAmount,
          partyName: cleanParty,
          category: input.category,
          paymentMode: input.paymentMode,
          date: input.date.trim(),
          voucherNo: cleanVoucher,
          notes: cleanNotes,
          createdByUid: profile.uid,
          createdByName: cleanActorName,
          updatedByUid: profile.uid,
          updatedByName: cleanActorName,
          createdAtMs: now,
          updatedAtMs: now,
          pendingSync: offlineWrite,
        };
        if (offlineWrite) {
          wasOfflineOrPendingRef.current = true;
          setHasPendingWrites(true);
        }
        setTransactions((prev) => sortTransactionsNewestFirst([created, ...prev]));
        return;
      }

      const newRef = doc(collection(db, 'transactions'));
      const writePromise = setDoc(newRef, {
        branch: input.branch,
        type: input.type,
        amount: validation.parsedAmount,
        partyName: cleanParty,
        category: input.category,
        paymentMode: input.paymentMode,
        date: input.date.trim(),
        voucherNo: cleanVoucher,
        notes: cleanNotes,
        createdByUid: profile.uid,
        createdByName: cleanActorName,
        updatedByUid: profile.uid,
        updatedByName: cleanActorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (!navigator.onLine) {
        wasOfflineOrPendingRef.current = true;
        setHasPendingWrites(true);
        void writePromise.catch((err) => {
          try {
            handleFirestoreError(err, OperationType.CREATE, `transactions/${newRef.id}`);
          } catch (wrapped) {
            setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        });
        return;
      }

      try {
        await writePromise;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `transactions/${newRef.id}`);
      }
    },
    [isOnline, previewConfig.isPreview, profile]
  );

  const getAuthIdToken = useCallback(async (): Promise<string | null> => {
    if (previewConfig.isPreview) return null;
    const current = auth.currentUser;
    if (!current) return null;
    return current.getIdToken();
  }, [previewConfig.isPreview]);

  const importTransactionsBatch = useCallback(
    async (inputs: TransactionInput[]): Promise<{ importedCount: number }> => {
      if (!profile) throw new Error('Not signed in.');
      if (inputs.length === 0) return { importedCount: 0 };

      const cleanActorName = (profile.displayName || profile.email).slice(
        0,
        SCHEMA_LIMITS.MAX_DISPLAY_NAME
      );

      const prepared: {
        branch: BranchId;
        type: TransactionInput['type'];
        amount: number;
        partyName: string;
        category: TransactionInput['category'];
        paymentMode: TransactionInput['paymentMode'];
        date: string;
        voucherNo: string;
        notes: string;
      }[] = [];

      for (let i = 0; i < inputs.length; i += 1) {
        const input = inputs[i];
        const validation = validateTransactionInput(input);
        if (!validation.valid) {
          throw new Error(
            `Row ${i + 1}: ${Object.values(validation.errors)[0] || 'Invalid transaction data.'}`
          );
        }
        if (!canUserAccessBranch(profile.role, input.branch)) {
          throw new Error(
            `Row ${i + 1}: You do not have permission to import entries for ${input.branch} office.`
          );
        }
        prepared.push({
          branch: input.branch,
          type: input.type,
          amount: validation.parsedAmount,
          partyName: input.partyName.trim().slice(0, SCHEMA_LIMITS.MAX_PARTY_NAME),
          category: input.category,
          paymentMode: input.paymentMode,
          date: input.date.trim(),
          voucherNo: input.voucherNo.trim().slice(0, SCHEMA_LIMITS.MAX_VOUCHER_NO),
          notes: input.notes.trim().slice(0, SCHEMA_LIMITS.MAX_NOTES),
        });
      }

      if (previewConfig.isPreview) {
        const now = Date.now();
        const offlineWrite = !isOnline;
        const createdList: CashTransaction[] = prepared.map((item, idx) => ({
          id: `prev-imp-${now}-${idx}`,
          ...item,
          createdByUid: profile.uid,
          createdByName: cleanActorName,
          updatedByUid: profile.uid,
          updatedByName: cleanActorName,
          createdAtMs: now - idx,
          updatedAtMs: now - idx,
          pendingSync: offlineWrite,
        }));
        if (offlineWrite) {
          wasOfflineOrPendingRef.current = true;
          setHasPendingWrites(true);
        }
        setTransactions((prev) => sortTransactionsNewestFirst([...createdList, ...prev]));
        return { importedCount: createdList.length };
      }

      // Commit in Firestore batches of <= 400 docs (Firestore hard limit is 500 ops/batch)
      const CHUNK_SIZE = 400;
      const offlineNow = !navigator.onLine;
      if (offlineNow) {
        wasOfflineOrPendingRef.current = true;
        setHasPendingWrites(true);
      }

      for (let offset = 0; offset < prepared.length; offset += CHUNK_SIZE) {
        const chunk = prepared.slice(offset, offset + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const item of chunk) {
          const newRef = doc(collection(db, 'transactions'));
          batch.set(newRef, {
            branch: item.branch,
            type: item.type,
            amount: item.amount,
            partyName: item.partyName,
            category: item.category,
            paymentMode: item.paymentMode,
            date: item.date,
            voucherNo: item.voucherNo,
            notes: item.notes,
            createdByUid: profile.uid,
            createdByName: cleanActorName,
            updatedByUid: profile.uid,
            updatedByName: cleanActorName,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const commitPromise = batch.commit();
        if (offlineNow) {
          void commitPromise.catch((err) => {
            try {
              handleFirestoreError(err, OperationType.WRITE, 'transactions');
            } catch (wrapped) {
              setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
            }
          });
        } else {
          try {
            await commitPromise;
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, 'transactions');
          }
        }
      }

      return { importedCount: prepared.length };
    },
    [isOnline, previewConfig.isPreview, profile]
  );

  const updateTransaction = useCallback(
    async (id: string, input: TransactionInput) => {
      if (!profile) throw new Error('Not signed in.');
      const validation = validateTransactionInput(input);
      if (!validation.valid) {
        throw new Error(Object.values(validation.errors)[0] || 'Invalid transaction data.');
      }
      if (!canUserAccessBranch(profile.role, input.branch)) {
        throw new Error('You do not have permission to edit entries for this branch.');
      }

      const cleanParty = input.partyName.trim().slice(0, SCHEMA_LIMITS.MAX_PARTY_NAME);
      const cleanVoucher = input.voucherNo.trim().slice(0, SCHEMA_LIMITS.MAX_VOUCHER_NO);
      const cleanNotes = input.notes.trim().slice(0, SCHEMA_LIMITS.MAX_NOTES);
      const cleanActorName = (profile.displayName || profile.email).slice(
        0,
        SCHEMA_LIMITS.MAX_DISPLAY_NAME
      );

      if (previewConfig.isPreview) {
        const now = Date.now();
        const offlineWrite = !isOnline;
        if (offlineWrite) {
          wasOfflineOrPendingRef.current = true;
          setHasPendingWrites(true);
        }
        setTransactions((prev) =>
          sortTransactionsNewestFirst(
            prev.map((tx) =>
              tx.id === id
                ? {
                    ...tx,
                    branch: profile.role === 'boss' ? input.branch : tx.branch,
                    type: input.type,
                    amount: validation.parsedAmount,
                    partyName: cleanParty,
                    category: input.category,
                    paymentMode: input.paymentMode,
                    date: input.date.trim(),
                    voucherNo: cleanVoucher,
                    notes: cleanNotes,
                    updatedByUid: profile.uid,
                    updatedByName: cleanActorName,
                    updatedAtMs: now,
                    pendingSync: offlineWrite || tx.pendingSync,
                  }
                : tx
            )
          )
        );
        return;
      }

      const txRef = doc(db, 'transactions', id);
      const updatePayload: Record<string, unknown> = {
        type: input.type,
        amount: validation.parsedAmount,
        partyName: cleanParty,
        category: input.category,
        paymentMode: input.paymentMode,
        date: input.date.trim(),
        voucherNo: cleanVoucher,
        notes: cleanNotes,
        updatedByUid: profile.uid,
        updatedByName: cleanActorName,
        updatedAt: serverTimestamp(),
      };
      if (profile.role === 'boss') {
        updatePayload.branch = input.branch;
      }

      const writePromise = updateDoc(txRef, updatePayload);
      if (!navigator.onLine) {
        wasOfflineOrPendingRef.current = true;
        setHasPendingWrites(true);
        void writePromise.catch((err) => {
          try {
            handleFirestoreError(err, OperationType.UPDATE, `transactions/${id}`);
          } catch (wrapped) {
            setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        });
        return;
      }

      try {
        await writePromise;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `transactions/${id}`);
      }
    },
    [isOnline, previewConfig.isPreview, profile]
  );

  const deleteTransaction = useCallback(
    async (id: string) => {
      if (!profile || profile.role !== 'boss') {
        throw new Error('Only Boss / Super Admin can delete transactions.');
      }
      if (previewConfig.isPreview) {
        setTransactions((prev) => prev.filter((tx) => tx.id !== id));
        return;
      }
      const writePromise = deleteDoc(doc(db, 'transactions', id));
      if (!navigator.onLine) {
        wasOfflineOrPendingRef.current = true;
        setHasPendingWrites(true);
        void writePromise.catch((err) => {
          try {
            handleFirestoreError(err, OperationType.DELETE, `transactions/${id}`);
          } catch (wrapped) {
            setFatalError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        });
        return;
      }
      try {
        await writePromise;
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `transactions/${id}`);
      }
    },
    [previewConfig.isPreview, profile]
  );

  const upsertAuthorizedUser = useCallback(
    async (email: string, displayName: string, role: UserRole) => {
      if (!profile || profile.role !== 'boss') {
        throw new Error('Only Boss / Super Admin can manage staff access.');
      }
      const check = validateAuthorizedUserInput(email, displayName, role);
      if (!check.valid) {
        throw new Error(check.error || 'Invalid user details.');
      }

      const key = emailToKey(check.normalizedEmail);
      const primaryKey = emailToKey(BOOTSTRAPPED_BOSS_EMAIL);
      const cleanName = displayName.trim().slice(0, SCHEMA_LIMITS.MAX_DISPLAY_NAME);
      const existingInState = authorizedUsers.find((u) => u.id === key);

      if (key === emailToKey(profile.email) && role !== 'boss') {
        throw new Error('You cannot remove your own Boss / Super Admin privileges.');
      }
      if (key === primaryKey && role !== 'boss') {
        throw new Error('The Primary Founder Admin role cannot be changed.');
      }

      const currentAdminCount = authorizedUsers.filter((u) => u.role === 'boss').length;
      const isAddingNewAdmin = role === 'boss' && existingInState?.role !== 'boss';
      if (isAddingNewAdmin && currentAdminCount >= MAX_TOTAL_ADMINS) {
        throw new Error(
          `Maximum of ${MAX_TOTAL_ADMINS} admins reached. Demote or revoke an existing Co-Admin before adding another.`
        );
      }

      if (previewConfig.isPreview) {
        const now = Date.now();
        setAuthorizedUsers((prev) => {
          const existing = prev.find((u) => u.id === key);
          if (existing) {
            return prev.map((u) =>
              u.id === key ? { ...u, displayName: cleanName || u.displayName, role, updatedAtMs: now } : u
            );
          }
          return [
            ...prev,
            {
              id: key,
              email: check.normalizedEmail,
              displayName: cleanName,
              role,
              addedByUid: profile.uid,
              createdAtMs: now,
              updatedAtMs: now,
            },
          ].sort((a, b) => a.email.localeCompare(b.email));
        });
        return;
      }

      const userRef = doc(db, 'authorizedUsers', key);
      try {
        const existingSnap = await getDoc(userRef);
        if (existingSnap.exists()) {
          if (key === emailToKey(profile.email) && role !== 'boss') {
            throw new Error('You cannot remove your own Boss / Super Admin privileges.');
          }
          if (key === primaryKey && role !== 'boss') {
            throw new Error('The Primary Founder Admin role cannot be changed.');
          }
          await updateDoc(userRef, {
            role,
            displayName: cleanName || String(existingSnap.data().displayName || ''),
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(userRef, {
            email: check.normalizedEmail,
            displayName: cleanName,
            role,
            addedByUid: profile.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        if (
          err instanceof Error &&
          (err.message.includes('cannot remove your own') ||
            err.message.includes('Primary Founder Admin'))
        ) {
          throw err;
        }
        handleFirestoreError(err, OperationType.WRITE, `authorizedUsers/${key}`);
      }
    },
    [authorizedUsers, previewConfig.isPreview, profile]
  );

  const addAdminsBatch = useCallback(
    async (
      rows: AdminDraftInput[]
    ): Promise<{ addedCount: number; promotedCount: number }> => {
      if (!profile || profile.role !== 'boss') {
        throw new Error('Only Boss / Super Admin can add Co-Admins.');
      }

      const check = validateAdminBatchInput(rows, authorizedUsers, MAX_TOTAL_ADMINS);
      if (!check.valid) {
        throw new Error(check.error || 'Please check the admin email addresses.');
      }

      const entries = check.entries;
      const promotedCount = entries.filter((e) => e.isPromotion).length;
      const addedCount = entries.length - promotedCount;

      if (previewConfig.isPreview) {
        const now = Date.now();
        setAuthorizedUsers((prev) => {
          const byId = new Map(prev.map((u) => [u.id, u]));
          entries.forEach((entry, idx) => {
            const existing = byId.get(entry.emailKey);
            if (existing) {
              byId.set(entry.emailKey, {
                ...existing,
                role: 'boss',
                displayName: entry.displayName || existing.displayName,
                updatedAtMs: now + idx,
              });
            } else {
              byId.set(entry.emailKey, {
                id: entry.emailKey,
                email: entry.normalizedEmail,
                displayName: entry.displayName,
                role: 'boss',
                addedByUid: profile.uid,
                createdAtMs: now + idx,
                updatedAtMs: now + idx,
              });
            }
          });
          return Array.from(byId.values()).sort((a, b) => a.email.localeCompare(b.email));
        });
        return { addedCount, promotedCount };
      }

      try {
        const existingSnaps = await Promise.all(
          entries.map((entry) => getDoc(doc(db, 'authorizedUsers', entry.emailKey)))
        );

        const batch = writeBatch(db);
        entries.forEach((entry, idx) => {
          const userRef = doc(db, 'authorizedUsers', entry.emailKey);
          const snap = existingSnaps[idx];
          if (snap.exists()) {
            batch.update(userRef, {
              role: 'boss',
              displayName: entry.displayName || String(snap.data().displayName || ''),
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(userRef, {
              email: entry.normalizedEmail,
              displayName: entry.displayName,
              role: 'boss',
              addedByUid: profile.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        });

        await batch.commit();
        return { addedCount, promotedCount };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'authorizedUsers');
      }
    },
    [authorizedUsers, previewConfig.isPreview, profile]
  );

  const updateAuthorizedUserRole = useCallback(
    async (emailKey: string, role: UserRole, displayName: string) => {
      if (!profile || profile.role !== 'boss') {
        throw new Error('Only Boss / Super Admin can update roles.');
      }
      if (emailKey === emailToKey(profile.email) && role !== 'boss') {
        throw new Error('You cannot demote your own Boss / Super Admin account.');
      }
      if (emailKey === emailToKey(BOOTSTRAPPED_BOSS_EMAIL) && role !== 'boss') {
        throw new Error('The Primary Founder Admin cannot be demoted.');
      }
      const targetUser = authorizedUsers.find((u) => u.id === emailKey);
      const currentAdminCount = authorizedUsers.filter((u) => u.role === 'boss').length;
      if (role === 'boss' && targetUser?.role !== 'boss' && currentAdminCount >= MAX_TOTAL_ADMINS) {
        throw new Error(
          `Maximum of ${MAX_TOTAL_ADMINS} admins reached. Demote or revoke a Co-Admin first.`
        );
      }

      const cleanName = displayName.trim().slice(0, SCHEMA_LIMITS.MAX_DISPLAY_NAME);

      if (previewConfig.isPreview) {
        setAuthorizedUsers((prev) =>
          prev.map((u) =>
            u.id === emailKey ? { ...u, role, displayName: cleanName, updatedAtMs: Date.now() } : u
          )
        );
        return;
      }

      try {
        await updateDoc(doc(db, 'authorizedUsers', emailKey), {
          role,
          displayName: cleanName,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `authorizedUsers/${emailKey}`);
      }
    },
    [authorizedUsers, previewConfig.isPreview, profile]
  );

  const revokeAuthorizedUser = useCallback(
    async (emailKey: string) => {
      if (!profile || profile.role !== 'boss') {
        throw new Error('Only Boss / Super Admin can revoke access.');
      }
      if (emailKey === emailToKey(profile.email)) {
        throw new Error('You cannot revoke your own active Boss account.');
      }
      if (emailKey === emailToKey(BOOTSTRAPPED_BOSS_EMAIL)) {
        throw new Error('The Primary Founder Admin account cannot be revoked.');
      }

      if (previewConfig.isPreview) {
        setAuthorizedUsers((prev) => prev.filter((u) => u.id !== emailKey));
        return;
      }

      try {
        await deleteDoc(doc(db, 'authorizedUsers', emailKey));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `authorizedUsers/${emailKey}`);
      }
    },
    [previewConfig.isPreview, profile]
  );

  const pendingCount = useMemo(
    () => countPendingTransactions(transactions),
    [transactions]
  );

  const syncStatus = useMemo(
    () =>
      deriveSyncViewModel({
        isOnline,
        hasPendingWrites,
        fromCache,
        pendingCount,
        justReconnected,
        persistenceMode,
      }),
    [isOnline, hasPendingWrites, fromCache, pendingCount, justReconnected]
  );

  if (fatalError) {
    throw fatalError;
  }

  return (
    <CashbookContext.Provider
      value={{
        accessStatus,
        authUser,
        profile,
        transactions,
        authorizedUsers,
        loadingData,
        isOnline,
        hasPendingWrites,
        fromCache,
        persistenceMode,
        syncStatus,
        dismissReconnectedBanner,
        activeScope,
        setActiveScope,
        theme,
        toggleTheme,
        authError,
        signInWithGoogle,
        signOut,
        addTransaction,
        importTransactionsBatch,
        getAuthIdToken,
        updateTransaction,
        deleteTransaction,
        upsertAuthorizedUser,
        addAdminsBatch,
        updateAuthorizedUserRole,
        revokeAuthorizedUser,
        fatalError,
      }}
    >
      {children}
    </CashbookContext.Provider>
  );
}

export function useCashbook(): CashbookContextValue {
  const ctx = useContext(CashbookContext);
  if (!ctx) {
    throw new Error('useCashbook must be used within a CashbookProvider');
  }
  return ctx;
}
