import type { User as FirebaseUser } from 'firebase/auth';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase/client.ts';
import type { UserAccount } from '../types/itqan.ts';

export const DEFAULT_FIRESTORE_WORKSPACE_ID = 'itqan-central-workspace';
const BOOTSTRAPPED_ADMIN_EMAIL = 'ebrahim11.11.2005@gmail.com';

const ALLOWED_WORKSPACE_TABLES = new Set([
  'centers',
  'students',
  'teachers',
  'circles',
  'attendance_sessions',
  'attendance_records',
  'recitations',
  'memorization_plans',
  'exams',
  'exam_results',
  'certificates',
  'tasks',
  'meetings',
  'decisions',
  'supervisory_visits',
  'admin_plans',
  'courses',
  'activities',
  'notifications',
  'audit_logs',
  'center_settings',
]);

export interface FirestoreWorkspaceRecordDoc {
  id: string;
  workspaceId: string;
  ownerUid: string;
  table: string;
  centerId: string;
  version: number;
  deleted: number;
  payload: Record<string, unknown>;
}

function toValidFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || 'rec_default';
}

function sanitizeFirestorePayload(record: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  const entries = Object.entries(record).slice(0, 40);
  for (const [key, val] of entries) {
    if (!key || val === undefined) continue;
    if (typeof val === 'string' && val.length > 200000) {
      // Skip oversized binary data URLs in mirror metadata so Firestore 1MB limit is respected.
      continue;
    }
    if (
      val === null ||
      typeof val === 'string' ||
      typeof val === 'number' ||
      typeof val === 'boolean' ||
      Array.isArray(val) ||
      typeof val === 'object'
    ) {
      sanitized[key] = val;
    }
  }
  return sanitized;
}

export async function signInFirebaseWithGoogle(): Promise<FirebaseUser> {
  const cred = await signInWithPopup(auth, googleProvider);
  if (!cred.user.emailVerified) {
    throw new Error('يجب أن يكون البريد الإلكتروني للحساب موثقًا لاستخدام المزامنة السحابية.');
  }
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function subscribeFirebaseAuth(cb: (user: FirebaseUser | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function ensureFirestoreUserAndWorkspace(
  fbUser: FirebaseUser,
  itqanUser: UserAccount | null,
  workspaceId = DEFAULT_FIRESTORE_WORKSPACE_ID
): Promise<{ workspaceId: string; ownerUid: string }> {
  const uid = fbUser.uid;
  const userPath = `users/${uid}`;
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (!userSnap.exists()) {
      const isBootstrapped = fbUser.email === BOOTSTRAPPED_ADMIN_EMAIL;
      await setDoc(doc(db, 'users', uid), {
        uid,
        displayName: (itqanUser?.full_name || fbUser.displayName || 'مستخدم إتقان').slice(0, 120),
        role: isBootstrapped ? 'super_admin' : 'member',
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }

  const privatePath = `users/${uid}/private/info`;
  try {
    const privateSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    const privatePayload = {
      uid,
      email: (fbUser.email || '').slice(0, 254),
      phone: (itqanUser?.phone || '').slice(0, 32),
      nationalId: (itqanUser?.national_id || '').slice(0, 64),
    };
    if (!privateSnap.exists()) {
      await setDoc(doc(db, 'users', uid, 'private', 'info'), {
        ...privatePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
        ...privatePayload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, privatePath);
  }

  const wsPath = `workspaces/${workspaceId}`;
  try {
    const wsSnap = await getDoc(doc(db, 'workspaces', workspaceId));
    if (!wsSnap.exists()) {
      await setDoc(doc(db, 'workspaces', workspaceId), {
        id: workspaceId,
        ownerUid: uid,
        name: 'منصة إتقان — مساحة المركز المركزية',
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { workspaceId, ownerUid: uid };
    }
    const existingOwner = String(wsSnap.data()?.ownerUid || uid);
    return { workspaceId, ownerUid: existingOwner };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, wsPath);
  }
}

export async function mirrorRecordToFirestore(params: {
  fbUser: FirebaseUser;
  workspaceId?: string;
  ownerUid?: string;
  table: string;
  op: 'upsert' | 'delete';
  record: Record<string, unknown>;
}): Promise<void> {
  const { fbUser, table, op, record } = params;
  const workspaceId = params.workspaceId || DEFAULT_FIRESTORE_WORKSPACE_ID;
  const resolvedTable = table === 'settings' ? 'center_settings' : table;
  if (!ALLOWED_WORKSPACE_TABLES.has(resolvedTable)) return;

  const rawRecId =
    resolvedTable === 'center_settings'
      ? String(record.center_id || 'default')
      : String(record.id || '');
  if (!rawRecId) return;

  const recordDocId = toValidFirestoreId(`${resolvedTable}__${rawRecId}`);
  const docPath = `workspaces/${workspaceId}/records/${recordDocId}`;
  const centerId = String(record.center_id || record.id || '').slice(0, 128);
  const version = Math.max(1, Math.min(1000000, Math.trunc(Number(record.version || 1))));
  const deleted = op === 'delete' || Number(record.deleted || 0) === 1 ? 1 : 0;
  const payload = sanitizeFirestorePayload(record);

  let ownerUid = params.ownerUid || fbUser.uid;
  try {
    const existing = await getDoc(doc(db, 'workspaces', workspaceId, 'records', recordDocId));
    if (!existing.exists()) {
      const wsSnap = await getDoc(doc(db, 'workspaces', workspaceId));
      if (wsSnap.exists() && typeof wsSnap.data()?.ownerUid === 'string') {
        ownerUid = wsSnap.data().ownerUid;
      }
      await setDoc(doc(db, 'workspaces', workspaceId, 'records', recordDocId), {
        id: recordDocId,
        workspaceId,
        ownerUid,
        table: resolvedTable,
        centerId,
        version,
        deleted,
        payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = existing.data();
      const nextVersion = Math.max(version, Number(existingData?.version || 1));
      await updateDoc(doc(db, 'workspaces', workspaceId, 'records', recordDocId), {
        centerId,
        version: nextVersion,
        deleted,
        payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export function subscribeFirestoreWorkspace(params: {
  fbUser: FirebaseUser;
  workspaceId?: string;
  onRemoteChange: (records: FirestoreWorkspaceRecordDoc[]) => void;
  onError?: (err: Error) => void;
}): Unsubscribe {
  const { fbUser, onRemoteChange, onError } = params;
  const workspaceId = params.workspaceId || DEFAULT_FIRESTORE_WORKSPACE_ID;
  const path = `workspaces/${workspaceId}/records`;

  const colRef = collection(db, 'workspaces', workspaceId, 'records');
  const recordsQuery =
    fbUser.email === BOOTSTRAPPED_ADMIN_EMAIL
      ? colRef
      : query(colRef, where('ownerUid', '==', fbUser.uid));

  return onSnapshot(
    recordsQuery,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      const docs: FirestoreWorkspaceRecordDoc[] = [];
      snapshot.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        if (data && typeof data.table === 'string' && typeof data.payload === 'object') {
          docs.push({
            id: String(data.id || d.id),
            workspaceId: String(data.workspaceId || workspaceId),
            ownerUid: String(data.ownerUid || ''),
            table: String(data.table),
            centerId: String(data.centerId || ''),
            version: Number(data.version || 1),
            deleted: Number(data.deleted || 0),
            payload: (data.payload as Record<string, unknown>) || {},
          });
        }
      });
      if (docs.length > 0) {
        onRemoteChange(docs);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}
