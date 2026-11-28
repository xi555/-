import { openDB, type IDBPDatabase } from 'idb';
import type { SystemStateBundle, UserAccount } from '../types/itqan.ts';
import { decryptPayload, encryptPayload, type EncryptedEnvelope } from '../utils/crypto.ts';

const DB_NAME = 'itqan_offline_db';
const DB_VERSION = 1;

export interface OutboxMutation {
  id: string;
  table: string;
  op: 'upsert' | 'delete';
  record: Record<string, unknown>;
  created_at: string;
  attempts: number;
  last_error?: string;
}

export interface OfflineAuthVaultEntry {
  national_id: string;
  user: UserAccount;
  token: string;
  saved_at: string;
  expires_at: string;
  envelope: EncryptedEnvelope;
}

let idbPromise: Promise<IDBPDatabase> | null = null;

export function getOfflineDb(): Promise<IDBPDatabase> {
  if (!idbPromise) {
    idbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('bundle')) {
          db.createObjectStore('bundle');
        }
        if (!db.objectStoreNames.contains('outbox')) {
          db.createObjectStore('outbox', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('offline_auth')) {
          db.createObjectStore('offline_auth', { keyPath: 'national_id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta');
        }
      },
    });
  }
  return idbPromise;
}

export function getDeviceId(): string {
  const key = 'itqan_device_id';
  try {
    let existing = localStorage.getItem(key);
    if (!existing) {
      existing = `dev-${crypto.randomUUID().slice(0, 12)}`;
      localStorage.setItem(key, existing);
    }
    return existing;
  } catch {
    return 'dev-web';
  }
}

export async function saveBundleToIdb(bundle: SystemStateBundle): Promise<void> {
  const db = await getOfflineDb();
  await db.put('bundle', bundle, 'current_bundle');
  await db.put('meta', new Date().toISOString(), 'last_sync_at');
  await db.put('meta', true, 'offline_ready');
}

export async function loadBundleFromIdb(): Promise<SystemStateBundle | null> {
  const db = await getOfflineDb();
  const data = await db.get('bundle', 'current_bundle');
  return (data as SystemStateBundle) || null;
}

export async function getOfflineMeta(): Promise<{ lastSyncAt: string | null; offlineReady: boolean }> {
  const db = await getOfflineDb();
  const lastSyncAt = (await db.get('meta', 'last_sync_at')) as string | undefined;
  const offlineReady = Boolean(await db.get('meta', 'offline_ready'));
  return { lastSyncAt: lastSyncAt || null, offlineReady };
}

export async function enqueueOutboxMutation(mutation: Omit<OutboxMutation, 'attempts' | 'created_at'>): Promise<void> {
  const db = await getOfflineDb();
  await db.put('outbox', {
    ...mutation,
    created_at: new Date().toISOString(),
    attempts: 0,
  });
}

export async function getOutboxMutations(): Promise<OutboxMutation[]> {
  const db = await getOfflineDb();
  const items = (await db.getAll('outbox')) as OutboxMutation[];
  return items.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function removeOutboxMutations(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getOfflineDb();
  const tx = db.transaction('outbox', 'readwrite');
  for (const id of ids) {
    await tx.store.delete(id);
  }
  await tx.done;
}

export async function clearOutbox(): Promise<void> {
  const db = await getOfflineDb();
  await db.clear('outbox');
}

export async function saveOfflineCredential(
  nationalId: string,
  password: string,
  user: UserAccount,
  token: string,
  graceDays = 7
): Promise<void> {
  const db = await getOfflineDb();
  const now = new Date();
  const expires = new Date(now.getTime() + graceDays * 86400000);
  const envelope = await encryptPayload({ user, token, verified: true }, password, 'auth_vault');
  const entry: OfflineAuthVaultEntry = {
    national_id: nationalId,
    user,
    token,
    saved_at: now.toISOString(),
    expires_at: expires.toISOString(),
    envelope,
  };
  await db.put('offline_auth', entry);
}

export async function verifyOfflineLogin(
  nationalId: string,
  password: string
): Promise<{ user: UserAccount; token: string } | null> {
  const db = await getOfflineDb();
  const entry = (await db.get('offline_auth', nationalId)) as OfflineAuthVaultEntry | undefined;
  if (!entry) return null;
  if (new Date(entry.expires_at).getTime() < Date.now()) {
    throw new Error('انتهت مدة السماح بالدخول المحلي دون إنترنت. يرجى الاتصال بالإنترنت لتحديث الجلسة.');
  }
  try {
    const decrypted = await decryptPayload<{ user: UserAccount; token: string; verified: boolean }>(
      entry.envelope,
      password
    );
    if (decrypted.user.status !== 'نشط') {
      throw new Error('الحساب موقوف');
    }
    return { user: decrypted.user, token: decrypted.token };
  } catch (err) {
    if (err instanceof Error && err.message.includes('موقوف')) throw err;
    return null;
  }
}

export async function getRememberedOfflineProfile(nationalId: string): Promise<UserAccount | null> {
  const db = await getOfflineDb();
  const entry = (await db.get('offline_auth', nationalId)) as OfflineAuthVaultEntry | undefined;
  if (!entry) return null;
  if (new Date(entry.expires_at).getTime() < Date.now()) return null;
  return entry.user;
}
