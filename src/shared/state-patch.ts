import type { AuditEntry, Broadcast, Conv, Message } from './types';

export interface ChatPatch {
  id: string;
  meta?: Omit<Conv, 'messages'>;
  rows?: [number, Message][];
  length?: number;
}

export type StatePatch = Partial<Omit<Broadcast, 'convs' | 'audit'>> & {
  chats?: ChatPatch[];
  order?: string[];
  auditTail?: { append: AuditEntry[]; length: number };
};

export function applyPatch(previous: Broadcast, patch: StatePatch): Broadcast {
  const { chats, order, auditTail, ...fields } = patch;
  const state = { ...previous, ...fields };
  if (chats || order) {
    const byId = new Map(previous.convs.map((c) => [c.id, c]));
    for (const { id, meta, rows, length } of chats || []) {
      const old = byId.get(id);
      let messages = old?.messages || [];
      if (rows) {
        messages = messages.slice(0, length);
        for (const [index, msg] of rows) messages[index] = msg;
      }
      byId.set(id, { ...(meta || old!), messages });
    }
    state.convs = (order || previous.convs.map((c) => c.id)).map((id) => byId.get(id)!);
  }
  if (auditTail) {
    const { append, length } = auditTail;
    state.audit = length ? previous.audit.concat(append).slice(-length) : [];
  }
  return state;
}
