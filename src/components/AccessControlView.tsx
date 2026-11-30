import React, { useMemo, useState } from 'react';
import { Plus, ShieldCheck, Trash2, UserPlus, X } from 'lucide-react';
import { useCashbook } from '../context/CashbookContext';
import { BOOTSTRAPPED_BOSS_EMAIL } from '../firebase/config';
import {
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  SCHEMA_LIMITS,
  type AuthorizedUserRecord,
  type UserRole,
} from '../types/cashbook';
import {
  emailToKey,
  formatTimestamp,
  getAdminSeatSummary,
  isPrimaryAdminEmail,
  MAX_ADDITIONAL_ADMINS,
  MAX_TOTAL_ADMINS,
  validateAdminBatchInput,
  validateAuthorizedUserInput,
  type AdminDraftInput,
} from '../utils/ledger';

const ROLES: UserRole[] = ['boss', 'dhaka_staff', 'chittagong_staff'];

function createInitialAdminRows(openSlots: number): AdminDraftInput[] {
  const count = Math.max(1, Math.min(2, openSlots));
  return Array.from({ length: count }, () => ({ email: '', displayName: '' }));
}

export function AccessControlView() {
  const {
    profile,
    authorizedUsers,
    upsertAuthorizedUser,
    addAdminsBatch,
    updateAuthorizedUserRole,
    revokeAuthorizedUser,
  } = useCashbook();

  const seatSummary = useMemo(
    () => getAdminSeatSummary(authorizedUsers, BOOTSTRAPPED_BOSS_EMAIL, MAX_TOTAL_ADMINS),
    [authorizedUsers]
  );

  // Multi-admin batch form state (supports adding 1, 2, or 3 Co-Admins at once)
  const [adminRows, setAdminRows] = useState<AdminDraftInput[]>(() =>
    createInitialAdminRows(Math.min(MAX_ADDITIONAL_ADMINS, seatSummary.remainingAdminSlots || 2))
  );
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminStatus, setAdminStatus] = useState<string | null>(null);
  const [savingAdmins, setSavingAdmins] = useState(false);

  // Branch staff / single-user authorization form state
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserRole>('dhaka_staff');
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [revokingUser, setRevokingUser] = useState<AuthorizedUserRecord | null>(null);

  if (profile?.role !== 'boss') {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
        <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
          Boss / Super Admin Access Required
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">
          Only authorized Boss / Admin accounts can configure branch staff and co-admin permissions.
        </p>
      </div>
    );
  }

  const myKey = emailToKey(profile.email);
  const maxBatchRows = Math.min(MAX_ADDITIONAL_ADMINS, seatSummary.remainingAdminSlots);
  const visibleAdminRows =
    maxBatchRows > 0 ? adminRows.slice(0, Math.max(1, maxBatchRows)) : [];

  const filledAdminCount = visibleAdminRows.filter(
    (r) => r.email.trim().length > 0
  ).length;

  const handleUpdateAdminRow = (
    index: number,
    field: keyof AdminDraftInput,
    value: string
  ) => {
    setAdminRows((prev) =>
      prev.map((row, i) => (i === index ? { ...row, [field]: value } : row))
    );
  };

  const handleAddAdminSlot = () => {
    if (visibleAdminRows.length >= maxBatchRows) return;
    setAdminRows((prev) => [...prev.slice(0, maxBatchRows - 1), { email: '', displayName: '' }]);
  };

  const handleRemoveAdminSlot = (index: number) => {
    if (visibleAdminRows.length <= 1) return;
    setAdminRows((prev) => prev.filter((_, i) => i !== index));
  };

  const handleAddAdminsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    setAdminStatus(null);

    const check = validateAdminBatchInput(
      visibleAdminRows,
      authorizedUsers,
      MAX_TOTAL_ADMINS
    );
    if (!check.valid) {
      setAdminError(check.error);
      return;
    }

    setSavingAdmins(true);
    try {
      const result = await addAdminsBatch(visibleAdminRows);
      const total = result.addedCount + result.promotedCount;
      const parts: string[] = [];
      if (result.addedCount > 0) {
        parts.push(`${result.addedCount} new ${result.addedCount === 1 ? 'Admin' : 'Admins'} added`);
      }
      if (result.promotedCount > 0) {
        parts.push(
          `${result.promotedCount} existing ${result.promotedCount === 1 ? 'member' : 'members'} promoted to Admin`
        );
      }
      setAdminStatus(
        `${parts.join(' and ')} (${total} total). They can sign in with Google immediately.`
      );
      const nextRemaining = Math.max(0, seatSummary.remainingAdminSlots - total);
      setAdminRows(createInitialAdminRows(Math.min(MAX_ADDITIONAL_ADMINS, nextRemaining)));
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to add admins.');
    } finally {
      setSavingAdmins(false);
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setStatusMessage(null);

    const check = validateAuthorizedUserInput(email, displayName, role);
    if (!check.valid) {
      setFormError(check.error);
      return;
    }

    setSaving(true);
    try {
      await upsertAuthorizedUser(check.normalizedEmail, displayName, role);
      setEmail('');
      setDisplayName('');
      setRole('dhaka_staff');
      setStatusMessage(`Authorized ${check.normalizedEmail} as ${ROLE_LABELS[role]}.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save user access.');
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (user: AuthorizedUserRecord, nextRole: UserRole) => {
    setFormError(null);
    setStatusMessage(null);
    setAdminError(null);
    setAdminStatus(null);
    try {
      await updateAuthorizedUserRole(user.id, nextRole, user.displayName);
      setStatusMessage(`Updated ${user.email} to ${ROLE_LABELS[nextRole]}.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to update role.');
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokingUser) return;
    setFormError(null);
    setStatusMessage(null);
    setAdminError(null);
    setAdminStatus(null);
    try {
      await revokeAuthorizedUser(revokingUser.id);
      setStatusMessage(`Revoked access for ${revokingUser.email}.`);
      setRevokingUser(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to revoke access.');
    }
  };

  const submitButtonLabel = savingAdmins
    ? 'Adding Admins…'
    : filledAdminCount >= 2
      ? `Add ${filledAdminCount} Admins`
      : 'Add Admin';

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Access Control &amp; Roles
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage Boss / Super Admins (Primary Admin + up to {MAX_ADDITIONAL_ADMINS} Co-Admins) and branch staff for Dhaka &amp; Chittagong offices.
        </p>
      </div>

      {/* Role Permissions Reference */}
      <section
        aria-label="Role permission definitions"
        className="grid grid-cols-1 md:grid-cols-3 gap-5"
      >
        {ROLES.map((r) => (
          <div
            key={r}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2"
          >
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {ROLE_LABELS[r]}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {ROLE_DESCRIPTIONS[r]}
            </p>
          </div>
        ))}
      </section>

      {/* Dedicated Admins & Co-Admins Section (Add 2-3 Admins at once) */}
      <section
        aria-label="Admins and Co-Admins management"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
      >
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0 mt-0.5">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Boss / Admin Team
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Add up to {MAX_ADDITIONAL_ADMINS} Co-Admins with full access to both offices, analytics, AI tools, and staff management.
              </p>
            </div>
          </div>

          <div className="text-left sm:text-right shrink-0">
            <p
              data-testid="admin-seat-count"
              className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              {seatSummary.totalAdmins} of {seatSummary.maxTotalAdmins} Admins Active
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {seatSummary.remainingAdminSlots > 0
                ? `${seatSummary.remainingAdminSlots} Co-Admin ${seatSummary.remainingAdminSlots === 1 ? 'slot' : 'slots'} available`
                : 'All admin slots filled'}
            </p>
          </div>
        </div>

        {/* Active Admins Roster */}
        <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="active-admins-list">
          {seatSummary.admins.map((admin) => {
            const isSelf = admin.id === myKey;
            const isPrimary = isPrimaryAdminEmail(admin.email, BOOTSTRAPPED_BOSS_EMAIL);
            const isLocked = isSelf || isPrimary;
            return (
              <li
                key={admin.id}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {admin.displayName || admin.email.split('@')[0]}
                    </p>
                    <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
                      {isPrimary ? 'Primary Admin' : 'Co-Admin'}
                    </span>
                    {isSelf && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        (You)
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {admin.email} · Updated {formatTimestamp(admin.updatedAtMs)}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {isLocked ? (
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {isPrimary ? 'Protected Owner' : 'Active Session'}
                    </span>
                  ) : (
                    <>
                      <label htmlFor={`admin-role-${admin.id}`} className="sr-only">
                        Role for admin {admin.email}
                      </label>
                      <select
                        id={`admin-role-${admin.id}`}
                        value={admin.role}
                        onChange={(e) => void handleRoleChange(admin, e.target.value as UserRole)}
                        className="min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => setRevokingUser(admin)}
                        aria-label={`Revoke admin access for ${admin.email}`}
                        className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        {/* Add 2-3 Co-Admins Batch Form */}
        <div className="p-6 bg-slate-50/70 dark:bg-slate-950/40 border-t border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Add Co-Admins (up to {MAX_ADDITIONAL_ADMINS})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Enter 1, 2, or 3 Google emails below to grant Boss / Admin access together. Existing staff emails will be promoted automatically.
              </p>
            </div>
          </div>

          {adminError && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
            >
              {adminError}
            </div>
          )}

          {adminStatus && (
            <div
              role="status"
              className="p-3.5 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 text-xs text-teal-800 dark:text-teal-300"
            >
              {adminStatus}
            </div>
          )}

          {seatSummary.remainingAdminSlots === 0 ? (
            <div
              data-testid="admin-limit-notice"
              className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-400"
            >
              All {seatSummary.maxTotalAdmins} admin seats are currently filled (1 Primary Admin + {MAX_ADDITIONAL_ADMINS} Co-Admins). To add a new admin, change an existing Co-Admin to a branch staff role or revoke their access above.
            </div>
          ) : (
            <form onSubmit={handleAddAdminsSubmit} noValidate className="space-y-4">
              <div className="space-y-3">
                {visibleAdminRows.map((row, index) => (
                  <div
                    key={index}
                    className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <div className="md:col-span-6">
                      <label
                        htmlFor={`co-admin-email-${index}`}
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Co-Admin {index + 1} Google Email
                      </label>
                      <input
                        id={`co-admin-email-${index}`}
                        type="email"
                        maxLength={SCHEMA_LIMITS.MAX_EMAIL}
                        placeholder={`director${index + 1}@stellarshipping.com`}
                        value={row.email}
                        onChange={(e) => handleUpdateAdminRow(index, 'email', e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>

                    <div className={visibleAdminRows.length > 1 ? 'md:col-span-5' : 'md:col-span-6'}>
                      <label
                        htmlFor={`co-admin-name-${index}`}
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Full Name (Optional)
                      </label>
                      <input
                        id={`co-admin-name-${index}`}
                        type="text"
                        maxLength={SCHEMA_LIMITS.MAX_DISPLAY_NAME}
                        placeholder="e.g. Nadia Rahman"
                        value={row.displayName}
                        onChange={(e) =>
                          handleUpdateAdminRow(index, 'displayName', e.target.value)
                        }
                        className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>

                    {visibleAdminRows.length > 1 && (
                      <div className="md:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleRemoveAdminSlot(index)}
                          aria-label={`Remove Co-Admin ${index + 1} row`}
                          className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 transition-colors cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <div>
                  {visibleAdminRows.length < maxBatchRows && (
                    <button
                      type="button"
                      onClick={handleAddAdminSlot}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4 shrink-0" />
                      <span>
                        Add {visibleAdminRows.length === 1 ? '2nd' : '3rd'} Admin Slot
                      </span>
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={savingAdmins}
                  className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>{submitButtonLabel}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* Authorize Branch Staff Form */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Authorize Branch Staff Email
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Grant Dhaka Office or Chittagong Office staff access. Once added, they can sign in immediately with Google.
          </p>
        </div>

        {formError && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
          >
            {formError}
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            className="p-3.5 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 text-xs text-teal-800 dark:text-teal-300"
          >
            {statusMessage}
          </div>
        )}

        <form onSubmit={handleAddUser} noValidate className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4">
            <label
              htmlFor="auth-email"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Google Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              maxLength={SCHEMA_LIMITS.MAX_EMAIL}
              placeholder="staff.dhaka@stellarshipping.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="auth-name"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Staff Name (Optional)
            </label>
            <input
              id="auth-name"
              type="text"
              maxLength={SCHEMA_LIMITS.MAX_DISPLAY_NAME}
              placeholder="e.g. Rashed Karim"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="auth-role"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Assigned Role
            </label>
            <select
              id="auth-role"
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {ROLES.map((r) => (
                <option
                  key={r}
                  value={r}
                  disabled={r === 'boss' && seatSummary.remainingAdminSlots === 0}
                >
                  {ROLE_LABELS[r]}
                  {r === 'boss' && seatSummary.remainingAdminSlots === 0 ? ' (Full)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>{saving ? 'Adding…' : 'Grant Access'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Branch Staff Directory */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Branch Staff Directory
          </h2>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            {seatSummary.staff.length} {seatSummary.staff.length === 1 ? 'member' : 'members'}
          </span>
        </div>

        {seatSummary.staff.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No branch staff authorized yet. Add Dhaka or Chittagong office staff above.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {seatSummary.staff.map((user) => (
              <li
                key={user.id}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {user.displayName || user.email.split('@')[0]}
                  </p>
                  <p className="font-mono text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {user.email} · Updated {formatTimestamp(user.updatedAtMs)}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <label htmlFor={`role-${user.id}`} className="sr-only">
                    Role for {user.email}
                  </label>
                  <select
                    id={`role-${user.id}`}
                    value={user.role}
                    onChange={(e) => void handleRoleChange(user, e.target.value as UserRole)}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    {ROLES.map((r) => (
                      <option
                        key={r}
                        value={r}
                        disabled={r === 'boss' && seatSummary.remainingAdminSlots === 0}
                      >
                        {ROLE_LABELS[r]}
                        {r === 'boss' && seatSummary.remainingAdminSlots === 0 ? ' (Full)' : ''}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => setRevokingUser(user)}
                    aria-label={`Revoke access for ${user.email}`}
                    className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Revoke Access Confirmation Modal */}
      {revokingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="revoke-user-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setRevokingUser(null)}
            aria-hidden="true"
          />
          <div className="relative w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2
              id="revoke-user-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              {revokingUser.role === 'boss' ? 'Revoke admin access?' : 'Revoke staff access?'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              <strong className="font-mono text-slate-900 dark:text-slate-100">
                {revokingUser.email}
              </strong>{' '}
              will immediately lose access to all branch ledgers. Existing entries they created remain preserved in the audit history.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRevokingUser(null)}
                className="min-h-[40px] px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRevoke()}
                className="min-h-[40px] px-4 py-2 text-sm font-semibold rounded-lg bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
              >
                Revoke Access
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
