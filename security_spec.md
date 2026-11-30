# Security Specification — BengalLedger Firestore Rules

## 1. Data Invariants

1. **Zero Unauthenticated Access**: Every read and write across all collections requires `request.auth != null` and `request.auth.token.email_verified == true`.
2. **Strict Branch Isolation**:
   - `dhaka_staff` can only read, create, and edit `transactions` where `branch == "dhaka"`. They can never read, list, create, or transfer transactions to `"chittagong"`.
   - `chittagong_staff` can only read, create, and edit `transactions` where `branch == "chittagong"`. They can never read, list, create, or transfer transactions to `"dhaka"`.
   - Only `boss` can view combined branches, reassign a transaction's branch, delete transactions, or manage `authorizedUsers`.
3. **One-Time Atomic Bootstrap**: Only when `/appConfig/bootstrap` does not exist can the first verified user atomically create both `/appConfig/bootstrap` and their own `/authorizedUsers/{emailKey}` document with `role: "boss"` in a single batch (`existsAfter`). Once initialized, `/appConfig/bootstrap` is immutable and no non-Boss can self-assign a role.
4. **PII Isolation**: `/authorizedUsers/{emailKey}` contains email addresses. Non-Boss users may only `get` their own document (`emailKey == emailToKey(request.auth.token.email)`) and are forbidden from listing `/authorizedUsers`. `/appConfig/bootstrap` stores zero PII (only `initialized`, `bossUid`, `createdAt`).
5. **Temporal & Authorship Immutability**: `createdAt`, `createdByUid`, `createdByName`, and `addedByUid` are immutable after creation; `createdAt` and `updatedAt` must strictly equal `request.time`.
6. **Strict Schema & Size Boundaries**: Every string is bounded by `maxLength` matching `firebase-blueprint.json`; `amount` must be a positive number `<= 1,000,000,000`; `keys().hasAll` + `keys().hasOnly` blocks shadow fields; `isValidId()` blocks ID poisoning.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)

1. **Unverified Email Spoof**: Caller has `email: "kazimuntasirh@gmail.com"` with `email_verified: false` attempting to list `authorizedUsers` or create a transaction.
2. **Self-Privilege Escalation After Bootstrap**: Authenticated non-Boss attempts to create `/authorizedUsers/attacker_gmail_com` with `role: "boss"` while `/appConfig/bootstrap` already exists.
3. **Orphaned Bootstrap Bypass**: First user tries to create `/authorizedUsers/first_gmail_com` with `role: "boss"` without atomically creating `/appConfig/bootstrap` in the same batch.
4. **Cross-Branch Read (Dhaka -> Chittagong)**: `dhaka_staff` attempts `get` or `list` on transactions where `branch == "chittagong"`.
5. **Cross-Branch Write (Dhaka -> Chittagong)**: `dhaka_staff` attempts to create a transaction with `branch: "chittagong"`.
6. **Branch Hijack on Update**: `dhaka_staff` attempts to update an existing Dhaka transaction and mutate `branch` to `"chittagong"`.
7. **Unauthorized Deletion**: `dhaka_staff` or `chittagong_staff` attempts `delete` on a transaction in their own branch.
8. **Shadow Field Injection**: Authorized user submits a transaction containing all required fields plus `"isApproved": true` (ghost field).
9. **Identity Spoofing on Create**: Authorized user creates a transaction with `createdByUid: "someone_else_uid"`.
10. **Immutable Audit Trail Tampering**: Authorized user updates a transaction and tries to alter `createdAt` or `createdByUid` or backdate `updatedAt` (not equal to `request.time`).
11. **Value & Resource Poisoning**: Authorized user submits `amount: -5000` or `notes` of 5,000 characters or a 200-character document ID containing invalid characters (`../bad`).
12. **PII Directory Scraping**: `dhaka_staff` attempts `list` on `/authorizedUsers` or `get` on another user's `/authorizedUsers/{otherKey}`.
13. **Co-Admin Founder Takeover**: A secondary Co-Admin (`role: "boss"`) attempts to demote (`role: "dhaka_staff"`) or delete the primary bootstrapped founder Boss record (`kazimuntasirh@gmail.com`) in `/authorizedUsers`.
