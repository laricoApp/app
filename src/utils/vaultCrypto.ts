export interface EncryptedVaultEnvelope {
  version: 1;
  cipher: 'AES-256-GCM';
  kdf: 'PBKDF2-HMAC-SHA256';
  iterations: 320000;
  salt: string;
  nonce: string;
  data: string;
}

export const VAULT_PBKDF2_ITERATIONS = 320_000;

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

async function deriveAes256Key(passphrase: string, salt: BufferSource): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: VAULT_PBKDF2_ITERATIONS,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptVaultDataWeb(
  passphrase: string,
  plaintext: string
): Promise<EncryptedVaultEnvelope> {
  if (passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters');
  }
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const nonce = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAes256Key(passphrase, salt);
  const encoded = new TextEncoder().encode(plaintext);

  const ciphertext = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce },
    key,
    encoded
  );

  return {
    version: 1,
    cipher: 'AES-256-GCM',
    kdf: 'PBKDF2-HMAC-SHA256',
    iterations: VAULT_PBKDF2_ITERATIONS,
    salt: toBase64(salt),
    nonce: toBase64(nonce),
    data: toBase64(new Uint8Array(ciphertext))
  };
}

export async function decryptVaultDataWeb(
  passphrase: string,
  envelope: EncryptedVaultEnvelope
): Promise<string> {
  const salt = new Uint8Array(fromBase64(envelope.salt));
  const nonce = new Uint8Array(fromBase64(envelope.nonce));
  const data = new Uint8Array(fromBase64(envelope.data));
  const key = await deriveAes256Key(passphrase, salt);

  const plaintextBuf = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: nonce },
    key,
    data
  );

  return new TextDecoder().decode(plaintextBuf);
}
