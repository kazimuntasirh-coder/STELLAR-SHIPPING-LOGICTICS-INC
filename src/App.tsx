import { useEffect, useState } from 'react';
import { AccessControlView } from './components/AccessControlView';
import { AiToolsView } from './components/AiToolsView';
import { AppShell } from './components/AppShell';
import { AuthScreen } from './components/AuthScreen';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LedgerView } from './components/LedgerView';
import { TransactionModal } from './components/TransactionModal';
import { CashbookProvider, useCashbook } from './context/CashbookContext';
import type { AppView, CashTransaction } from './types/cashbook';

function CashbookWorkspace() {
  const { accessStatus, profile } = useCashbook();
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<CashTransaction | null>(null);

  useEffect(() => {
    if (profile && profile.role !== 'boss' && activeView === 'access') {
      setActiveView('dashboard');
    }
  }, [profile, activeView]);

  if (accessStatus !== 'authorized' || !profile) {
    return <AuthScreen />;
  }

  const handleOpenQuickAdd = () => {
    setEditingTx(null);
    setModalOpen(true);
  };

  const handleEditTransaction = (tx: CashTransaction) => {
    setEditingTx(tx);
    setModalOpen(true);
  };

  return (
    <>
      <AppShell
        activeView={activeView}
        onChangeView={setActiveView}
        onOpenQuickAdd={handleOpenQuickAdd}
      >
        {activeView === 'dashboard' && (
          <DashboardView
            onOpenQuickAdd={handleOpenQuickAdd}
            onNavigateLedger={() => setActiveView('ledger')}
            onNavigateImport={() => setActiveView('import')}
            onEditTransaction={handleEditTransaction}
          />
        )}
        {activeView === 'ledger' && (
          <LedgerView
            onOpenQuickAdd={handleOpenQuickAdd}
            onNavigateImport={() => setActiveView('import')}
            onEditTransaction={handleEditTransaction}
          />
        )}
        {activeView === 'import' && (
          <AiToolsView onNavigateLedger={() => setActiveView('ledger')} />
        )}
        {activeView === 'access' && <AccessControlView />}
      </AppShell>

      <TransactionModal
        open={modalOpen}
        editingTransaction={editingTx}
        onClose={() => {
          setModalOpen(false);
          setEditingTx(null);
        }}
        onOpenAiTools={() => setActiveView('import')}
      />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CashbookProvider>
        <CashbookWorkspace />
      </CashbookProvider>
    </ErrorBoundary>
  );
}
