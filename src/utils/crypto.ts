function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function sha256Hex(text: string): Promise<string> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface EncryptedEnvelope {
  format: 'ITQAN_ENC_V1';
  schema_version: number;
  kind: 'backup' | 'sync' | 'auth_vault';
  created_at: string;
  salt: string;
  iv: string;
  checksum: string;
  ciphertext: string;
}

export async function encryptPayload(
  data: unknown,
  password: string,
  kind: EncryptedEnvelope['kind']
): Promise<EncryptedEnvelope> {
  const json = JSON.stringify(data);
  const checksum = await sha256Hex(json);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt);
  const encoded = new TextEncoder().encode(json);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, encoded);

  return {
    format: 'ITQAN_ENC_V1',
    schema_version: 1,
    kind,
    created_at: new Date().toISOString(),
    salt: toBase64(salt),
    iv: toBase64(iv),
    checksum,
    ciphertext: toBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptPayload<T = unknown>(
  envelope: EncryptedEnvelope,
  password: string
): Promise<T> {
  if (!envelope || envelope.format !== 'ITQAN_ENC_V1') {
    throw new Error('صيغة الملف غير مدعومة أو تالفة');
  }
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const ciphertext = fromBase64(envelope.ciphertext);
  const key = await deriveAesKey(password, salt);
  let decryptedBuf: ArrayBuffer;
  try {
    decryptedBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
  } catch {
    throw new Error('كلمة المرور غير صحيحة أو الملف تالف');
  }
  const json = new TextDecoder().decode(decryptedBuf);
  const actualChecksum = await sha256Hex(json);
  if (actualChecksum !== envelope.checksum) {
    throw new Error('فشل التحقق من سلامة البيانات (Checksum Mismatch)');
  }
  return JSON.parse(json) as T;
}
