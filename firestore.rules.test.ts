/**
 * Phase 0 Payload-First Security Test Specification for ITQAN Firestore Rules.
 * Verifies all "Dirty Dozen" adversarial payloads and valid owner/admin flows.
 * Can be executed against @firebase/rules-unit-testing with Firestore Emulator.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated workspace create',
    path: '/workspaces/ws_unauth',
    operation: 'create',
    auth: null,
    payload: { id: 'ws_unauth', ownerUid: 'u1', name: 'Test', status: 'active' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Email spoofing without email_verified',
    path: '/users/u1/private/info',
    operation: 'get',
    auth: { uid: 'spoof', email: 'ebrahim11.11.2005@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Self-assigned super_admin role on user creation',
    path: '/users/attacker',
    operation: 'create',
    auth: { uid: 'attacker', email: 'a@example.com', email_verified: true },
    payload: { uid: 'attacker', displayName: 'Attacker', role: 'super_admin', status: 'active' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Non-admin creating /admins grant',
    path: '/admins/attacker',
    operation: 'create',
    auth: { uid: 'attacker', email: 'a@example.com', email_verified: true },
    payload: { uid: 'attacker', grantedBy: 'attacker' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Ghost field injection on workspace update',
    path: '/workspaces/ws1',
    operation: 'update',
    auth: { uid: 'owner1', email: 'o@example.com', email_verified: true },
    payload: { name: 'Renamed', isVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Owner UID spoofing on workspace create',
    path: '/workspaces/ws_spoof',
    operation: 'create',
    auth: { uid: 'attacker', email: 'a@example.com', email_verified: true },
    payload: { id: 'ws_spoof', ownerUid: 'victim', name: 'Spoofed', status: 'active' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'ID poisoning exceeding regex/size limit',
    path: `/workspaces/${'x'.repeat(200)}`,
    operation: 'create',
    auth: { uid: 'owner1', email: 'o@example.com', email_verified: true },
    payload: { id: 'x'.repeat(200), ownerUid: 'owner1', name: 'Big', status: 'active' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Client-forged timestamp on create',
    path: '/workspaces/ws_time',
    operation: 'create',
    auth: { uid: 'owner1', email: 'o@example.com', email_verified: true },
    payload: {
      id: 'ws_time',
      ownerUid: 'owner1',
      name: 'Backdated',
      status: 'active',
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immutable ownerUid mutation on record update',
    path: '/workspaces/ws1/records/rec1',
    operation: 'update',
    auth: { uid: 'owner1', email: 'o@example.com', email_verified: true },
    payload: { ownerUid: 'otherUser' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Cross-user PII read attempt',
    path: '/users/victim/private/info',
    operation: 'get',
    auth: { uid: 'attacker', email: 'a@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Terminal archived workspace reactivation by non-admin',
    path: '/workspaces/ws_archived',
    operation: 'update',
    auth: { uid: 'owner1', email: 'o@example.com', email_verified: true },
    payload: { status: 'active' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket list query across other users workspace records',
    path: '/workspaces/ws_other/records',
    operation: 'list',
    auth: { uid: 'attacker', email: 'a@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
