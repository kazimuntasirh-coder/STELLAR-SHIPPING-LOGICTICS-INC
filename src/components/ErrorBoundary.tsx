import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  isQuotaError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', isQuotaError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message || 'An unexpected error occurred.';
    let isQuotaError = readable.toLowerCase().includes('quota exceeded');

    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed && parsed.error) {
        isQuotaError = parsed.error.toLowerCase().includes('quota exceeded');
        if (parsed.error.toLowerCase().includes('missing or insufficient permissions')) {
          readable = `Access denied while performing "${parsed.operationType}" on "${parsed.path || 'database'}". Verify your role permissions with the Boss / Super Admin.`;
        } else {
          readable = parsed.error;
        }
      }
    } catch {
      // Plain error string
    }

    return { hasError: true, message: readable, isQuotaError };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Stellar Shipping & Logistics Inc. ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400 mb-4">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {this.state.isQuotaError ? 'Daily Database Quota Reached' : 'Unable to Complete Request'}
              </h1>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-6">
              {this.state.isQuotaError
                ? 'Firestore daily free-tier quota has been exceeded. Quota resets automatically the next day.'
                : this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-teal-700 hover:bg-teal-800 text-white transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
