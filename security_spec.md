# ITQAN Firebase Security Specification (Phase 0)

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every unspecified path under `/databases/{database}/documents` is explicitly denied (`allow read, write: if false`).
2. **Verified Identity & Anti-Spoofing**: All reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`. Users cannot assign themselves `'super_admin'` or `'admin'` roles on profile creation (`role == 'member'` unless verified admin), nor create `/admins/{userId}` documents unless already an admin.
3. **PII Isolation**: Email, phone number, and national ID are isolated under `/users/{userId}/private/{docId}` and never stored on `/users/{userId}`. Only the owner (`request.auth.uid == userId`) or a verified admin can read `/users/{userId}/private/{docId}`.
4. **Master Gate Relational Integrity**: Subcollections `/workspaces/{workspaceId}/members/{memberId}` and `/workspaces/{workspaceId}/records/{recordId}` verify parent `/workspaces/{workspaceId}` ownership via `get()` on single-document operations (`get`, `create`, `update`, `delete`), and enforce `resource.data.ownerUid == request.auth.uid` on `list` queries without `get()`/`exists()` inside `allow list`.
5. **Temporal Integrity & Immutability**: `createdAt` must equal `request.time` on `create` and remain immutable on `update`; `updatedAt` must equal `request.time` on both `create` and `update`. Ownership fields (`uid`, `ownerUid`, `workspaceId`, `id`, `table`) are immutable after creation.
6. **Terminal State Locking**: Workspaces with `status == 'archived'` and memberships with `status == 'revoked'` reject further non-admin updates.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated Write**: Create `/workspaces/ws1` with `request.auth == null`.
2. **Unverified Email Spoofing**: Read `/users/owner1/private/info` as `ebrahim11.11.2005@gmail.com` with `email_verified: false`.
3. **Self-Assigned Privilege Escalation**: Create `/users/attacker` with `{ role: 'super_admin', ... }`.
4. **Admin Collection Tampering**: Create `/admins/attacker` by a non-admin user.
5. **Ghost / Shadow Field Injection**: Update `/workspaces/ws1` adding `{ isVerified: true }` (must fail `hasOnly`).
6. **Owner UID Spoofing**: Create `/workspaces/ws1` with `ownerUid: 'victimUid'` while signed in as `attackerUid`.
7. **ID Poisoning / Path Exhaustion**: Create `/workspaces/../../../evil` or a 300-character document ID (`isValidId` fails).
8. **Client-Forged Timestamp**: Create `/workspaces/ws1` with `createdAt: '2020-01-01T00:00:00Z'` instead of `request.time`.
9. **Immutable Field Mutation**: Update `/workspaces/ws1/records/rec1` attempting to alter `ownerUid`, `workspaceId`, `table`, or `createdAt`.
10. **PII Cross-User Read**: Read `/users/victimUid/private/info` while authenticated as `attackerUid`.
11. **Terminal State Bypass**: Non-admin attempts to update `/workspaces/ws_archived` (`status: 'archived'`) back to `'active'`.
12. **Blanket List Query Scraping**: List `/workspaces/ws1/records` without `where('ownerUid', '==', request.auth.uid)` (must reject non-owned docs).
