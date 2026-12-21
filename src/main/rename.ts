// v0.2.0 renamed CharacterBot to PixelBot, and PixelBot became OCTO CREW. These
// move an older install over once.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { readProfile, writeStateFile } from './store';
import type { Conv } from '../shared/types';

export const LEGACY_NAME = 'CharacterBot';
// Older names, newest first.
export const LEGACY_NAMES = ['PixelBot', LEGACY_NAME];

// Claude Code keeps sessions under ~/.claude/projects/<cwd with every
// non-alphanumeric character turned into "-">.
const projectKey = (dir: string): string => dir.replace(/[^a-zA-Z0-9]/g, '-');

// Keep collisions at the old path. Never merge through a symlink.
function moveFolder(src: string, dest: string): void {
  const to = fs.lstatSync(dest, { throwIfNoEntry: false });
  if (!to) return fs.renameSync(src, dest);
  const from = fs.lstatSync(src);
  if (!from.isDirectory() || !to.isDirectory()) return;
  // On case-insensitive volumes …-workspaces- and …-Workspaces- can be one folder.
  if (from.dev === to.dev && from.ino === to.ino) return fs.renameSync(src, dest);
  for (const entry of fs.readdirSync(src)) {
    const target = path.join(dest, entry);
    if (!fs.lstatSync(target, { throwIfNoEntry: false })) fs.renameSync(path.join(src, entry), target);
  }
  try { fs.rmdirSync(src); } catch {} // still holds a conflicting entry
}

function moveSessions(projects: string, from: string, to: string): void {
  const oldKey = projectKey(from) + '-', newKey = projectKey(to) + '-';
  let names: string[];
  try { names = fs.readdirSync(projects); } catch { return; } // Claude is optional.
  for (const name of names) {
    if (!name.startsWith(oldKey)) continue;
    try {
      moveFolder(path.join(projects, name), path.join(projects, newKey + name.slice(oldKey.length)));
    } catch { /* An inaccessible project must not block other Bots' sessions. */ }
  }
}

// v0.4.0 could move the profile but skip a whole Claude project if its destination
// existed. The old profile is gone, so only recover transcripts the chat still uses.
export function recoverSessions(convs: Conv[], profiles: string[], workspaces: string,
  projects = path.join(os.homedir(), '.claude', 'projects')): void {
  const moved = profiles.filter((p) => !fs.existsSync(p));
  if (!moved.length || !fs.existsSync(projects)) return;
  const byBot = new Map<string, Set<string>>();
  for (const conv of convs) {
    for (const [bot, session] of Object.entries(conv.sessions || {})) {
      if (!/^[\w-]+$/.test(bot) || session?.engine === 'codex' || typeof session?.id !== 'string'
        || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(session.id)) continue;
      const ids = byBot.get(bot);
      if (ids) ids.add(session.id);
      else byBot.set(bot, new Set([session.id]));
    }
  }
  for (const [bot, ids] of byBot) {
    const dest = path.join(projects, projectKey(path.join(workspaces, bot)));
    for (const profile of moved) {
      const src = path.join(projects, projectKey(path.join(profile, 'workspaces', bot)));
      try {
        if (!fs.lstatSync(src, { throwIfNoEntry: false })?.isDirectory()) continue;
        const existing = fs.lstatSync(dest, { throwIfNoEntry: false });
        if (existing && !existing.isDirectory()) continue;
        for (const id of ids) {
          const file = id + '.jsonl';
          if (fs.lstatSync(path.join(dest, file), { throwIfNoEntry: false })
            || !fs.lstatSync(path.join(src, file), { throwIfNoEntry: false })?.isFile()) continue;
          fs.mkdirSync(dest, { recursive: true });
          const sidecar = path.join(src, id);
          if (fs.lstatSync(sidecar, { throwIfNoEntry: false })?.isDirectory()) moveFolder(sidecar, path.join(dest, id));
          fs.renameSync(path.join(src, file), path.join(dest, file));
        }
      } catch { /* Leave inaccessible sessions in place for the next launch. */ }
    }
  }
}

const profileData = (name: string) => /^(state\.json|agents\.json|secrets\.bin)(\.|$)|^(workspaces|codex|icons)$/i.test(name);

// Only update absolute paths, never quotations in chat, prompts or saved memories.
function movePaths(text: string, from: string, to: string, moved?: (relative: string) => boolean): string {
  const prefix = from + path.sep;
  let changed = false;
  const data = JSON.parse(text, (key, value) => {
    if (typeof value !== 'string' || !value.startsWith(prefix) || ['content', 'text', 'output', 'prompt', 'systemPrompt'].includes(key)) return value;
    const relative = value.slice(prefix.length);
    if (moved && !moved(relative)) return value;
    changed = true;
    return to + path.sep + relative;
  });
  return changed ? JSON.stringify(data) : text;
}

// Migrate a legacy profile once, including paths and Claude session keys.
export function moveDataDir(from: string, to: string, claudeProjects = path.join(os.homedir(), '.claude', 'projects')): boolean {
  if (!fs.existsSync(from)) return false;
  const existing = fs.existsSync(to) ? fs.readdirSync(to) : [];
  if (existing.some(profileData) || !fs.readdirSync(from).some(profileData)) return false;
  const saved = readProfile(from);
  // Chromium may already have created this folder. Keep any unrecognized files.
  const backup = existing.length ? `${to}.before-migration-${crypto.randomUUID()}` : null;
  if (backup) fs.renameSync(to, backup);
  try {
    fs.renameSync(from, to);
    if (saved) writeStateFile(path.join(to, saved.name), movePaths(saved.text, from, to));
  } catch (err) {
    if (!fs.existsSync(from)) fs.renameSync(to, from);
    if (backup) fs.renameSync(backup, to);
    throw err;
  }
  moveSessions(claudeProjects, path.join(from, 'workspaces'), path.join(to, 'workspaces'));
  return true;
}

// v0.4.6 moved Bot workspaces out of the data folder (<data>/workspaces/<bot>)
// into a folder of their own, so nothing secret sits above a Bot's working
// directory. Moves each Bot's folder, rewrites the paths in state.json and moves
// the Claude sessions keyed by the old working directory. Returns true when it moved something.
export function moveWorkspaces(dataDir: string, to: string, claudeProjects = path.join(os.homedir(), '.claude', 'projects')): boolean {
  const from = path.join(dataDir, 'workspaces');
  let names: string[];
  try {
    names = fs.readdirSync(from);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false; // nothing to move
    throw err; // unreadable: stop before the app starts using an empty new folder
  }
  const saved = readProfile(dataDir);
  fs.mkdirSync(to, { recursive: true });
  for (const name of names) moveFolder(path.join(from, name), path.join(to, name));
  // Include folders moved before an interrupted write. Leave the old root for retries.
  if (saved) {
    const text = movePaths(saved.text, from, to, (relative) => {
      const [bot, entry] = relative.split(path.sep, 2);
      if (!bot || bot === '..' || entry === '..') return false;
      if (!fs.existsSync(path.join(from, bot))) return fs.existsSync(path.join(to, bot));
      // A conflict kept this Bot's folder. Other entries may already have moved.
      return !!entry && !fs.existsSync(path.join(from, bot, entry)) && fs.existsSync(path.join(to, bot, entry));
    });
    if (text !== saved.text) writeStateFile(path.join(dataDir, saved.name), text);
  }
  try { fs.rmdirSync(from); } catch {} // left in place if anything couldn't move
  moveSessions(claudeProjects, from, to);
  return true;
}

// Decrypts a safeStorage blob written under the old app name. On macOS the key
// is the "<name> Safe Storage" Keychain password (Chromium's v10 format:
// AES-128-CBC, PBKDF2-SHA1 with salt "saltysalt", 1003 rounds, IV of spaces).
export function decryptLegacy(blob: Buffer, password: string | null): string | null {
  if (!password || blob.subarray(0, 3).toString() !== 'v10') return null;
  try {
    const key = crypto.pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
    const d = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
    return Buffer.concat([d.update(blob.subarray(3)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// Reads an old Keychain password without blocking the app; macOS asks the user
// once to let OCTO CREW read the PixelBot (or CharacterBot) item. Null when there
// is no such item (exit 44). Any other failure (Deny, timeout) rejects, so a
// refusal doesn't open the next item's prompt right after; 다시 시도 asks again.
export function legacyPassword(name = LEGACY_NAME): Promise<string | null> {
  if (process.platform !== 'darwin') return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    execFile('security', ['find-generic-password', '-w', '-s', `${name} Safe Storage`], { timeout: 120000 }, (err, out) => {
      try { resolve(keychainResult(err, out)); } catch (e) { reject(e); }
    });
  });
}

// `security` exits 44 when the item doesn't exist; anything else (Deny, timeout) throws.
export function keychainResult(err: (Error & { code?: unknown }) | null, out: unknown): string | null {
  if (!err) return String(out).trim();
  if (err.code === 44) return null;
  throw err;
}
