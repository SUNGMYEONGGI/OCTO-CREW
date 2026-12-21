import { isDeepStrictEqual } from 'node:util';
import type { AuditEntry, Broadcast, Conv, Message, State, StreamChunk } from '../shared/types';
import type { ChatPatch, StatePatch } from '../shared/state-patch';

interface Chat {
  meta: Omit<Conv, 'messages'>;
  messages: Message[];
  source: Message[];
  waiting: number;
}

type Send = (...args: ['state', Broadcast, number] | ['patch', StatePatch, number] | ['stream', StreamChunk]) => void;

// One renderer. Keep references to message rows and the last audit entry,
// never a second copy of chat history or attachments.
export class StateSync {
  private fields = new Map<string, unknown>();
  private chats = new Map<string, Chat>();
  private edits = new Map<string, Set<Message>>();
  private lastAudit?: AuditEntry;
  private auditEdits = new Set<AuditEntry>();
  private waiting = 0;
  private initialized = false;
  private dirty = false;
  private failed = false;
  private timer?: NodeJS.Timeout;
  private quiet?: NodeJS.Timeout;
  private deadline?: NodeJS.Timeout;

  constructor(private state: State, private snapshot: () => Broadcast, private send: Send,
    private save: () => void, private onSaveError: (err: unknown) => void) {}

  init() { this.publish('state'); this.initialized = true; }
  refresh() { if (this.initialized) this.timer ??= setTimeout(() => this.publish('patch'), 30); }
  change() { this.dirty = true; this.refresh(); }

  stream(convId: string, msg: Message, text: string) {
    if (!text) return;
    msg.content += text;
    this.scheduleSave();
    if (this.initialized) this.send('stream', { convId, msgId: msg.id, text });
  }

  // Appends and removals are visible from the list. In-place edits need the row.
  edit(conv: Conv, msg: Message) {
    if (!this.edits.has(conv.id)) this.edits.set(conv.id, new Set());
    this.edits.get(conv.id)!.add(msg);
    this.change();
  }

  editAudit(entry: AuditEntry) {
    this.auditEdits.add(entry);
    this.change();
  }

  private conversations(patch: StatePatch) {
    const order = this.state.convs.map((c) => c.id);
    if (!isDeepStrictEqual(order, [...this.chats.keys()])) patch.order = order;
    const next = new Map<string, Chat>();
    this.waiting = 0;
    for (const { messages, ...meta } of this.state.convs) {
      const { id } = meta;
      const old = this.chats.get(id);
      const delta: ChatPatch = { id };
      if (!isDeepStrictEqual(meta, old?.meta)) delta.meta = meta;
      const edits = this.edits.get(id);
      const chat = old || { meta, messages: [], source: messages, waiting: 0 };
      if (delta.meta) chat.meta = structuredClone(meta);
      if (!old || edits || chat.source !== messages || chat.messages.length !== messages.length || chat.messages.at(-1) !== messages.at(-1)) {
        const rows: [number, Message][] = [];
        chat.waiting = 0;
        messages.forEach((m, i) => {
          if (m !== chat.messages[i] || edits?.has(m)) rows.push([i, m]);
          if ((m.card?.type === 'question' || m.card?.type === 'meeting') && m.card.answer == null) chat.waiting++;
        });
        if (rows.length || chat.messages.length !== messages.length) {
          delta.rows = rows;
          delta.length = messages.length;
          chat.messages = messages.slice();
        }
        chat.source = messages;
      }
      if (delta.meta || delta.rows) (patch.chats ??= []).push(delta);
      next.set(id, chat);
      this.waiting += chat.waiting;
    }
    this.chats = next;
    this.edits.clear();

    const { audit } = this.state;
    if (this.auditEdits.size) {
      patch.auditEdits = audit.filter(entry => this.auditEdits.has(entry));
      this.auditEdits.clear();
    }
    if (this.lastAudit !== audit.at(-1)) {
      const start = this.lastAudit ? audit.lastIndexOf(this.lastAudit) + 1 : 0;
      patch.auditTail = { append: audit.slice(start), length: audit.length };
      this.lastAudit = audit.at(-1);
    }
  }

  private publish(mode: 'state' | 'patch' | 'flush') {
    clearTimeout(this.timer);
    this.timer = undefined;
    const data = this.snapshot();
    const patch: StatePatch = {};
    const checkStored = mode !== 'patch' || this.dirty;
    if (checkStored) this.conversations(patch);
    let changed = Boolean(patch.chats || patch.order || patch.auditTail || patch.auditEdits);
    for (const [key, value] of Object.entries(data)) {
      if (key === 'convs' || key === 'audit') continue;
      const durable = Object.hasOwn(this.state, key);
      if (durable && !checkStored) continue;
      if (this.fields.has(key) && isDeepStrictEqual(this.fields.get(key), value)) continue;
      if (durable) changed = true;
      this.fields.set(key, structuredClone(value));
      Object.assign(patch, { [key]: value });
    }
    // A reload can see a change before the asynchronous action that made it returns.
    if (changed && (this.dirty || this.initialized)) this.scheduleSave();
    this.dirty = false;
    if (mode === 'flush') return;
    const badge = this.waiting + data.runtime.pending.length;
    if (mode === 'state') this.send('state', data, badge);
    else if (Object.keys(patch).length) this.send('patch', patch, badge);
  }

  private scheduleSave() {
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.write(), 400);
    this.deadline ??= setTimeout(() => this.write(), 2000);
  }

  private write(quitting = false) {
    clearTimeout(this.quiet);
    clearTimeout(this.deadline);
    this.quiet = this.deadline = undefined;
    try {
      this.save();
      this.failed = false;
    } catch (err) {
      if (!this.failed && !quitting) this.onSaveError(err);
      this.failed = true;
    }
  }

  flush() {
    if (this.initialized || this.dirty) this.publish('flush');
    if (this.quiet || this.failed) this.write(true);
    return !this.failed;
  }
}
