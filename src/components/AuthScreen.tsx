import { useState } from 'react';
import { Building2, LogOut, Moon, ShieldCheck, Sun } from 'lucide-react';
import { useCashbook } from '../context/CashbookContext';

export function AuthScreen() {
  const {
    accessStatus,
    authUser,
    authError,
    signInWithGoogle,
    signOut,
    theme,
    toggleTheme,
  } = useCashbook();
  const [signingIn, setSigningIn] = useState(false);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-8">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-teal-700 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
            SS
          </div>
          <span className="font-display font-bold text-base sm:text-lg tracking-tight text-slate-900 dark:text-slate-100 truncate">
            Stellar Shipping &amp; Logistics Inc.
          </span>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-6">
            <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
              Stellar Shipping &amp; Logistics Inc. · Dhaka &amp; Chittagong Cashbook
            </p>
            <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-[1.12]">
              Real-time cash balances across every branch office.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
              Track funds received, office expenses, shipper settlements, AI-parsed Excel registers, and remaining cash in Bangladeshi Taka (৳) with instant Cloud Firestore sync and branch-level staff access control.
            </p>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-6">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Boss / Super Admin
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Combined Dhaka &amp; Chittagong totals, live analytics, and staff permissions.
                </p>
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Dhaka Office Staff
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Isolated entry, editing, and reporting strictly for the Dhaka ledger.
                </p>
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Chittagong Staff
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Isolated entry, editing, and reporting strictly for the Chittagong ledger.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8">
              {accessStatus === 'loading' && (
                <div className="py-10 text-center space-y-3">
                  <div className="w-8 h-8 mx-auto rounded-full border-2 border-teal-700 border-t-transparent animate-spin" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    Verifying account permissions…
                  </p>
                </div>
              )}

              {accessStatus === 'unauthenticated' && (
                <div className="space-y-6">
                  <div className="space-y-2">
                    <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                      Sign in to Stellar Shipping Cashbook
                    </h2>
                    <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                      Use your authorized Google account. The first user to sign in is automatically configured as Boss / Super Admin.
                    </p>
                  </div>

                  {authError && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
                    >
                      {authError}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={signingIn}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-3 px-4 py-3 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="currentColor"
                        d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.48-1.71 4.35-5.27 4.35-3.17 0-5.76-2.63-5.76-5.88s2.59-5.88 5.76-5.88c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.15 14.69 3.2 12.17 3.2 7.21 3.2 3.2 7.22 3.2 12.2s4.01 9 8.97 9c5.18 0 8.62-3.64 8.62-8.77 0-.59-.06-1.04-.14-1.33z"
                      />
                    </svg>
                    <span>{signingIn ? 'Connecting to Google…' : 'Continue with Google'}</span>
                  </button>

                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex items-start gap-2.5">
                      <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                      <span>
                        Firestore rules enforce strict branch isolation on every read and write.
                      </span>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <Building2 className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                      <span>
                        Offline local caching keeps entries consistent during intermittent branch connectivity.
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {accessStatus === 'unauthorized' && (
                <div className="space-y-5">
                  <div className="space-y-2">
                    <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                      Access approval required
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      Your Google account is signed in, but it has not been assigned to a branch ledger yet.
                    </p>
                  </div>

                  <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Signed-in email</p>
                    <p className="font-mono text-sm font-medium text-slate-900 dark:text-slate-100 break-all">
                      {authUser?.email}
                    </p>
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Share this email address with the Boss / Super Admin so they can add you under Access Control as Dhaka Office Staff, Chittagong Office Staff, or Boss.
                  </p>

                  <button
                    type="button"
                    onClick={() => void signOut()}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign out and switch account</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
