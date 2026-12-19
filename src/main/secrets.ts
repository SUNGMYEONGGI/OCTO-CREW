import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import type { SafeStorage } from 'electron';
import type { OauthRecord } from './oauth';
import * as rename from './rename';

// The app's own entries in secrets.bin sit beside the user's ${NAME} secrets.
export interface SecretStore {
  [name: string]: unknown;
  __oauth?: Record<string, OauthRecord>;
  __google_client?: { client_id: string; client_secret?: string };
  __clients?: Record<string, { client_id: string; client_secret?: string }>;
  __webhooks?: Record<string, string>;
  __deletedKeys?: string[];
  __signedOut?: string[];
}

type Keychain = Pick<SafeStorage, 'isAsyncEncryptionAvailable' | 'encryptStringAsync' | 'decryptStringAsync'>;

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function parse(text: string): SecretStore {
  const data: SecretStore = JSON.parse(text);
  const accounts = (map: unknown, check: (v: unknown) => boolean) =>
    map === undefined || (record(map) && Object.values(map).every(check));
  const names = (value: unknown) => value === undefined || (Array.isArray(value) && value.every((v) => typeof v === 'string'));
  if (!record(data) || !accounts(data.__oauth, record) || !accounts(data.__clients, record)
    || !names(data.__deletedKeys) || !names(data.__signedOut)
    || !accounts(data.__webhooks, (v) => typeof v === 'string')) throw new Error('시크릿 파일 형식이 올바르지 않아요');
  return data;
}

const missing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';
const locked = (err: unknown) => (err as { isTemporarilyUnavailable?: boolean })?.isTemporarilyUnavailable;

export class SecretStorage {
  private current: SecretStore = {};
  private blocked = true;
  private legacy = false;
  private importing: Promise<boolean> | null = null;
  pending: Promise<void> | null = null;

  constructor(private file: string, private safe: Keychain, private changed: () => void, private password = rename.legacyPassword) {}

  read(): Readonly<SecretStore> { return this.current; }
  private get legacyFile() { return this.file + '.legacy'; }
  get needsLegacyImport() { return this.legacy && !this.blocked; }
  get legacyStatus() { return this.importing ? 'importing' : this.legacy || this.blocked ? 'failed' : null; }

  // Link first: a second unreadable file must never replace the recovery copy.
  private async setAside(from: string) {
    await fs.link(from, this.legacyFile);
    this.legacy = true;
    await fs.unlink(from);
  }

  async load() {
    if (!this.blocked) return;
    try {
      this.legacy = await fs.stat(this.legacyFile).then(() => true, (err) => {
        if (!missing(err)) throw err;
        return false;
      });
      if (!this.legacy) {
        // Before v0.4.1 the set-aside file was named after CharacterBot.
        try { await this.setAside(this.file + '.' + rename.LEGACY_NAME); }
        catch (err) { if (!missing(err)) throw err; }
      }
      const data = await fs.readFile(this.file).catch((err) => {
        if (!missing(err)) throw err;
        return null;
      });
      if (data) {
        if (!await this.safe.isAsyncEncryptionAvailable()) return;
        let text: string | undefined;
        try { text = (await this.safe.decryptStringAsync(data)).result; }
        catch (err) {
          if (locked(err) || this.legacy || data.subarray(0, 3).toString() !== 'v10') return;
          await this.setAside(this.file);
        }
        if (text !== undefined) this.current = parse(text);
      }
      this.blocked = false;
    } catch {
      // Keep the original in place on I/O or parse errors. Retry from settings.
      this.blocked = true;
    }
  }

  // Take the snapshot inside the queue. Only publish it after atomic replacement.
  update(change: (s: SecretStore) => void | false): Promise<void> {
    const write = (this.pending || Promise.resolve()).then(async () => {
      if (this.blocked) throw new Error('기존 시크릿을 읽지 못했어요. 설정에서 다시 시도해 주세요');
      const draft = structuredClone(this.current);
      if (change(draft) === false) return;
      // Remember removals in the encrypted file until the recovery copy is gone.
      if (this.legacy) {
        for (const [key, value] of Object.entries(this.current)) {
          if (typeof value === 'string' && !Object.hasOwn(draft, key) && !draft.__deletedKeys?.includes(key)) (draft.__deletedKeys ??= []).push(key);
        }
        for (const id of Object.keys(this.current.__oauth || {})) {
          if (!draft.__oauth?.[id] && !draft.__signedOut?.includes(id)) (draft.__signedOut ??= []).push(id);
        }
      } else {
        delete draft.__deletedKeys;
        delete draft.__signedOut;
      }
      const tmp = this.file + '.' + randomUUID() + '.tmp';
      try {
        if (!await this.safe.isAsyncEncryptionAvailable()) throw new Error();
        const encrypted = await this.safe.encryptStringAsync(JSON.stringify(draft));
        await fs.writeFile(tmp, encrypted, { mode: 0o600, flag: 'wx', flush: true });
        await fs.rename(tmp, this.file);
      } catch {
        await fs.rm(tmp, { force: true }).catch(() => {});
        throw new Error('시크릿을 저장하지 못했어요. macOS 키체인과 파일 권한을 확인해 주세요');
      }
      this.current = draft;
      this.changed();
    });
    const drained = write.catch(() => {}).then(() => { if (this.pending === drained) this.pending = null; });
    this.pending = drained;
    return write;
  }

  oauthSaver(id: string, rec: OauthRecord) {
    let previous = this.current.__oauth?.[id];
    return async () => {
      const snapshot = structuredClone(rec);
      await this.update((s) => {
        // A refresh that finishes after sign-out must not put its tokens back.
        if (!isDeepStrictEqual(s.__oauth?.[id], previous)) throw new Error('로그인 상태가 변경됐어요');
        (s.__oauth ??= {})[id] = snapshot;
      });
      previous = snapshot;
    };
  }

  syncWebhooks(ids: string[], rotate?: string) {
    return this.update((s) => {
      const saved = s.__webhooks || {};
      // Background sync must not generate replacements for tokens awaiting recovery.
      const active = this.legacy ? ids.filter((id) => saved[id] || id === rotate) : ids;
      if (!rotate && active.length === Object.keys(saved).length && active.every((id) => saved[id])) return false;
      s.__webhooks = Object.fromEntries(active.map((id) => [id, id !== rotate && saved[id] || randomBytes(24).toString('base64url')]));
    });
  }

  importLegacy(): Promise<boolean> {
    if (!this.legacy && !this.blocked) return Promise.resolve(true);
    return this.importing ||= this.mergeLegacy().catch(() => false).finally(() => { this.importing = null; });
  }

  private async mergeLegacy(): Promise<boolean> {
    if (this.blocked) {
      await this.load();
      if (this.blocked) return false;
      this.changed();
    }
    if (!this.legacy) return true;
    const data = await fs.readFile(this.legacyFile);
    let text: string | null = null;
    try { text = (await this.safe.decryptStringAsync(data)).result; }
    catch (err) {
      if (locked(err) || data.subarray(0, 3).toString() !== 'v10') return false;
      for (const name of rename.LEGACY_NAMES) {
        text = rename.decryptLegacy(data, await this.password(name));
        if (text != null) break;
      }
    }
    if (text == null) return false;
    const old = parse(text);
    // A Keychain prompt can take minutes. Merge only after it resolves, per account.
    await this.update((s) => {
      for (const key of s.__deletedKeys || []) delete old[key];
      for (const id of s.__signedOut || []) delete old.__oauth?.[id];
      if (old.__oauth) s.__oauth = { ...old.__oauth, ...s.__oauth };
      if (old.__clients) s.__clients = { ...old.__clients, ...s.__clients };
      if (old.__webhooks) s.__webhooks = { ...old.__webhooks, ...s.__webhooks };
      for (const [key, value] of Object.entries(old)) if (!Object.hasOwn(s, key) && key !== '__proto__') s[key] = value;
    });
    await fs.unlink(this.legacyFile);
    this.legacy = false;
    return true;
  }
}
