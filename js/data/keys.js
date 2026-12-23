import { dbGet, dbPut, dbDelete } from '../store/db.js';
import { maskSecret } from '../util/format.js';

const VAULT_ID = 'api_key_vault_v1';
const PBKDF2_ITERATIONS = 310000;

let unlockedVault = null; // Hanya di memori
let vaultMeta = { exists: false, encrypted: true, unlocked: false };

function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(password, saltBytes) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('WebCrypto API tidak tersedia (pastikan situs dibuka lewat HTTPS atau localhost).');
  }
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function emptyPayload() {
  return {
    rotationEnabled: false,
    keys: [], // {id, provider, label, value, addedAt, lastOk, lastError, cooldownUntil}
    mt5Url: 'http://127.0.0.1:8765',
    proxyToken: '',
  };
}

export async function initVaultStatus() {
  try {
    const rec = await dbGet('keys', VAULT_ID);
    if (!rec) {
      vaultMeta = { exists: false, encrypted: true, unlocked: false };
      return vaultMeta;
    }
    if (rec.mode === 'plain') {
      unlockedVault = Object.assign(emptyPayload(), rec.data || {});
      vaultMeta = { exists: true, encrypted: false, unlocked: true };
    } else {
      vaultMeta = { exists: true, encrypted: true, unlocked: Boolean(unlockedVault) };
    }
    return vaultMeta;
  } catch {
    vaultMeta = { exists: false, encrypted: true, unlocked: false };
    return vaultMeta;
  }
}

export function getVaultMeta() {
  return { ...vaultMeta };
}

export function isVaultUnlocked() {
  return Boolean(unlockedVault);
}

export async function createOrUnlockVault(password, encrypted = true) {
  const rec = await dbGet('keys', VAULT_ID);
  if (!rec) {
    unlockedVault = emptyPayload();
    await persistVault(password, encrypted);
    vaultMeta = { exists: true, encrypted, unlocked: true };
    return true;
  }
  if (rec.mode === 'plain') {
    unlockedVault = Object.assign(emptyPayload(), rec.data || {});
    vaultMeta = { exists: true, encrypted: false, unlocked: true };
    return true;
  }
  if (!password) throw new Error('Masukkan kata sandi brankas.');
  const salt = b64ToBytes(rec.salt);
  const iv = b64ToBytes(rec.iv);
  const ct = b64ToBytes(rec.ciphertext);
  const key = await deriveKey(password, salt);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  } catch {
    throw new Error('Kata sandi salah atau data brankas rusak.');
  }
  const parsed = JSON.parse(new TextDecoder().decode(plain));
  unlockedVault = Object.assign(emptyPayload(), parsed);
  vaultMeta = { exists: true, encrypted: true, unlocked: true };
  return true;
}

export function lockVault() {
  if (vaultMeta.encrypted) {
    unlockedVault = null;
    vaultMeta.unlocked = false;
  }
}

let cachedPass = null; // opsional hanya selama sesi tab jika pengguna baru membuka
export async function persistVault(password = null, encrypted = vaultMeta.encrypted) {
  if (!unlockedVault) throw new Error('Brankas belum dibuka.');
  if (!encrypted) {
    await dbPut('keys', { id: VAULT_ID, mode: 'plain', data: unlockedVault, updatedAt: Date.now() });
    vaultMeta = { exists: true, encrypted: false, unlocked: true };
    cachedPass = null;
    return;
  }
  const pw = password || cachedPass;
  if (!pw) throw new Error('Kata sandi diperlukan untuk menyimpan perubahan terenkripsi.');
  cachedPass = pw;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pw, salt);
  const raw = new TextEncoder().encode(JSON.stringify(unlockedVault));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, raw));
  await dbPut('keys', {
    id: VAULT_ID,
    mode: 'aes-gcm',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    ciphertext: bytesToB64(ct),
    updatedAt: Date.now(),
  });
  vaultMeta = { exists: true, encrypted: true, unlocked: true };
}

export async function rememberSessionUnlock(password, encrypted = true) {
  await createOrUnlockVault(password, encrypted);
  if (encrypted) cachedPass = password;
}

export async function destroyVault() {
  await dbDelete('keys', VAULT_ID);
  unlockedVault = null;
  cachedPass = null;
  vaultMeta = { exists: false, encrypted: true, unlocked: false };
}

export function listKeysMasked(provider = null) {
  if (!unlockedVault) return [];
  return unlockedVault.keys
    .filter((k) => !provider || k.provider === provider)
    .map((k) => ({
      id: k.id,
      provider: k.provider,
      label: k.label || k.provider,
      masked: maskSecret(k.value),
      addedAt: k.addedAt,
      lastOk: k.lastOk || null,
      lastError: k.lastError || null,
      cooldownUntil: k.cooldownUntil || 0,
    }));
}

export function getProviderKeyRecords(provider) {
  if (!unlockedVault) return [];
  return unlockedVault.keys.filter((k) => k.provider === provider);
}

export function getActiveKey(provider, budgetFn = null) {
  const list = getProviderKeyRecords(provider);
  if (!list.length) return null;
  const now = Date.now();
  if (!unlockedVault.rotationEnabled) {
    const first = list[0];
    return (first.cooldownUntil || 0) > now ? null : first;
  }
  const available = list.filter((k) => (k.cooldownUntil || 0) <= now);
  if (!available.length) return null;
  if (!budgetFn) return available[0];
  available.sort((a, b) => (budgetFn(b) || 0) - (budgetFn(a) || 0));
  return available[0];
}

export function getRotationEnabled() {
  return Boolean(unlockedVault && unlockedVault.rotationEnabled);
}

export async function setRotationEnabled(flag) {
  if (!unlockedVault) throw new Error('Buka brankas kunci terlebih dahulu.');
  unlockedVault.rotationEnabled = Boolean(flag);
  await persistVault();
}

export async function addApiKey({ provider, label, value }) {
  if (!unlockedVault) throw new Error('Buka brankas kunci terlebih dahulu.');
  const clean = String(value || '').trim();
  if (!clean) throw new Error('Kunci tidak boleh kosong.');
  const entry = {
    id: `${provider}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    provider,
    label: String(label || provider).trim(),
    value: clean,
    addedAt: Date.now(),
    lastOk: null,
    lastError: null,
    cooldownUntil: 0,
  };
  unlockedVault.keys.push(entry);
  await persistVault();
  return maskSecret(clean);
}

export async function removeApiKey(id) {
  if (!unlockedVault) return;
  unlockedVault.keys = unlockedVault.keys.filter((k) => k.id !== id);
  await persistVault();
}

export function markKeyStatus(id, { ok, error = null, cooldownMs = 0 }) {
  if (!unlockedVault) return;
  const k = unlockedVault.keys.find((x) => x.id === id);
  if (!k) return;
  if (ok) {
    k.lastOk = Date.now();
    k.lastError = null;
    k.cooldownUntil = 0;
  } else {
    k.lastError = error || 'Galat';
    if (cooldownMs > 0) k.cooldownUntil = Date.now() + cooldownMs;
  }
}

export function getVaultConfig() {
  return {
    mt5Url: (unlockedVault && unlockedVault.mt5Url) || 'http://127.0.0.1:8765',
    proxyToken: (unlockedVault && unlockedVault.proxyToken) || '',
  };
}

export async function saveVaultConfig({ mt5Url, proxyToken }) {
  if (!unlockedVault) throw new Error('Buka brankas kunci terlebih dahulu.');
  if (mt5Url !== undefined) unlockedVault.mt5Url = String(mt5Url).trim().replace(/\/+$/, '');
  if (proxyToken !== undefined) unlockedVault.proxyToken = String(proxyToken).trim();
  await persistVault();
}
