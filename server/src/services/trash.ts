import type { ImapFlow } from 'imapflow';
import type { DbClient } from '../db/client.js';

type Message = {
  id: string;
  account_id: string | null;
  imap_uid: number | null;
  imap_folder: string;
  rfc_message_id: string;
  direction: string;
  trash_origin: string | null;
};
type Mailbox = { client: ImapFlow; trash: string; sent: string };
type Connect = (id: string) => Promise<Mailbox>;

// A UID only identifies a message in one folder. Verify the envelope before
// moving, including after a UIDVALIDITY reset or a previous interrupted move.
async function locate(client: ImapFlow, message: Message, useUid: boolean) {
  const matches = async (uid: number) => {
    const item = await client.fetchOne(String(uid), { envelope: true }, { uid: true });
    return item && item.envelope?.messageId === message.rfc_message_id;
  };
  if (useUid && message.imap_uid && await matches(message.imap_uid)) return message.imap_uid;
  const id = message.rfc_message_id;
  if (!id || /[\r\n]/.test(id)) throw new Error('Missing Message-ID');
  const candidates = await client.search({ header: { 'message-id': id } }, { uid: true });
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length !== 1 || !await matches(candidates[0])) throw new Error('Ambiguous IMAP message');
  return candidates[0];
}

export async function moveMessage(box: Mailbox, m: Message, restore: boolean) {
  const { client, trash, sent } = box;
  // Never emulate MOVE with a mailbox-wide EXPUNGE on servers without MOVE.
  if (!client.capabilities.has('MOVE')) throw new Error('IMAP MOVE unavailable');
  const source = !m.imap_uid && m.direction === 'outbound' && !m.trash_origin ? sent : m.imap_folder;
  const destination = restore ? m.trash_origin || 'INBOX' : trash;
  if (source === destination) throw new Error('Invalid IMAP destination');
  const lock = await client.getMailboxLock(source);
  let nextUid: number | undefined;
  try {
    const uid = await locate(client, m, true);
    if (uid) {
      const result = await client.messageMove(String(uid), destination, { uid: true });
      if (!result) throw new Error('IMAP MOVE failed');
      nextUid = result.uidMap?.get(uid);
    }
  } finally {
    lock.release();
  }
  // Some servers omit COPYUID. Also recover if a previous MOVE succeeded
  // remotely but the local update was interrupted.
  if (!nextUid) {
    const target = await client.getMailboxLock(destination);
    try {
      nextUid = await locate(client, m, false) ?? undefined;
    } finally {
      target.release();
    }
  }
  if (!nextUid) throw new Error('Cannot verify destination');
  return { imap_uid: nextUid, imap_folder: destination, trash_origin: restore ? null : source };
}

const busy = new Set<string>();

export async function moveConversations(db: DbClient, user: string, ids: string[], restore: boolean, connect: Connect) {
  const boxes = new Map<string, Mailbox>();
  const moved: string[] = [];
  const failed: string[] = [];
  const transfer = async (m: Message, back: boolean) => {
    if (!m.account_id) {
      if (m.imap_uid) throw new Error('Mailbox disconnected');
      return;
    }
    let box = boxes.get(m.account_id);
    if (!box) {
      box = await connect(m.account_id);
      boxes.set(m.account_id, box);
    }
    const next = await moveMessage(box, m, back);
    await db.query(
      `UPDATE messages SET imap_uid=$1, imap_folder=$2, trash_origin=$3 WHERE id=$4 AND user_id=$5`,
      [next.imap_uid, next.imap_folder, next.trash_origin, m.id, user]
    );
    Object.assign(m, next);
  };
  try {
    for (const id of new Set(ids)) {
      const key = user + ':' + id;
      if (busy.has(key)) { failed.push(id); continue; }
      busy.add(key);
      const changed: Message[] = [];
      try {
        const { rows } = await db.query<Message>(
          `SELECT m.id, m.account_id, m.imap_folder, m.imap_uid, m.rfc_message_id, m.direction, m.trash_origin
           FROM messages m JOIN threads t ON t.id=m.thread_id AND t.user_id=m.user_id
           WHERE t.user_id=$1 AND t.id=$2 AND (t.trashed_at IS NOT NULL)=$3`,
          [user, id, restore]
        );
        if (!rows.length) throw new Error('Unavailable conversation');
        // Leave already transferred messages alone on a retry.
        for (const row of rows) {
          if (row.account_id && Boolean(row.trash_origin) !== restore) continue;
          await transfer(row, restore);
          if (row.account_id) changed.push(row);
        }
        const updated = await db.query(
          `UPDATE threads SET trashed_at=CASE WHEN $3 THEN NULL ELSE NOW() END, updated_at=NOW()
           WHERE user_id=$1 AND id=$2 AND (trashed_at IS NOT NULL)=$3
             AND (SELECT COUNT(*) FROM messages WHERE thread_id=$2)=$4`,
          [user, id, restore, rows.length]
        );
        if (!updated.rowCount) throw new Error('Conversation changed');
        moved.push(id);
      } catch {
        // IMAP has no cross-folder transaction. Retain every confirmed UID
        // even if compensation fails, so retrying continues where we stopped.
        for (const row of changed.reverse()) await transfer(row, !restore).catch(() => {});
        failed.push(id);
      } finally {
        busy.delete(key);
      }
    }
  } finally {
    await Promise.all([...boxes.values()].map(box => box.client.logout().catch(() => {})));
  }
  return { moved, failed };
}

// Follow moves made by other clients without importing arbitrary old trash.
// Only act on known Message-IDs that have disappeared from the source folder.
export class TrashSync {
  private cursors = new Map<string, { validity: bigint; next: number; count: number }>();

  async reconcile(db: DbClient, user: string, account: string, box: Mailbox) {
    const { client, trash } = box;
    const previous = this.cursors.get(account);
    const lock = await client.getMailboxLock(trash);
    const incoming = new Map<string, number>();
    let removed: (Message & {thread_id:string})[] = [];
    let cursor;
    try {
      const folder = client.mailbox;
      if (!folder) return false;
      const { uidValidity: validity, uidNext: next, exists: count } = folder;
      cursor = { validity, next, count };
      const same = previous && previous.validity === validity;
      if (same && previous.next === next && previous.count === count) return false;
      if (count && (!same || previous.next < next)) {
        const range = same ? `${previous.next}:*` : `${Math.max(1, count - 199)}:*`;
        for await (const item of client.fetch(range, { envelope:true, uid:true }, {uid:Boolean(same)})) {
          const id = item.envelope?.messageId;
          if (id && (!same || item.uid >= previous.next)) incoming.set(id, item.uid);
        }
      }
      if (!same || count < previous.count + next - previous.next) {
        const tracked = await db.query<Message & {thread_id:string}>(
          `SELECT id, thread_id, imap_uid, imap_folder, rfc_message_id, trash_origin FROM messages
           WHERE user_id=$1 AND account_id=$2 AND trash_origin IS NOT NULL AND imap_folder=$3`,
          [user, account, trash]);
        if (tracked.rows.length) {
          const present = new Set(await client.search({all:true}, {uid:true}) || []);
          removed = tracked.rows.filter(row => row.imap_uid && !present.has(row.imap_uid));
        }
      }
    } finally {
      lock.release();
    }

    const arrivals = incoming.size ? (await db.query<Message & {thread_id:string}>(
      `SELECT id, thread_id, imap_uid, imap_folder, rfc_message_id, trash_origin, direction FROM messages
       WHERE user_id=$1 AND account_id=$2 AND trash_origin IS NULL AND rfc_message_id=ANY($3::text[])`,
      [user, account, [...incoming.keys()]])).rows : [];
    let changed = false;
    for (const m of [...arrivals, ...removed]) {
      const key = user + ':' + m.thread_id;
      if (busy.has(key)) continue;
      busy.add(key);
      try {
        const restoring = !!m.trash_origin;
        const original = m.trash_origin || (!m.imap_uid && m.direction === 'outbound' ? box.sent : m.imap_folder);
        if (original === trash) continue;
        let folder = original;
        const find = async (path: string) => {
          const guard = await client.getMailboxLock(path);
          try { return await locate(client, m, !restoring); }
          finally { guard.release(); }
        };
        let match = await find(folder);
        if (restoring && !match && folder !== 'INBOX') {
          folder = 'INBOX';
          match = await find(folder);
        }
        if (restoring ? !match : match) continue;
        const result = await db.query(
          `UPDATE messages SET imap_uid=$1, imap_folder=$2, trash_origin=$3
           WHERE id=$4 AND user_id=$5 AND imap_folder=$6 AND imap_uid IS NOT DISTINCT FROM $7`,
          [restoring ? match : incoming.get(m.rfc_message_id), restoring ? folder : trash,
           restoring ? null : original, m.id, user, m.imap_folder, m.imap_uid]);
        if (!result.rowCount) continue;
        // A single externally removed message must not hide the remaining conversation.
        await db.query(
          `UPDATE threads SET trashed_at=CASE WHEN EXISTS (
            SELECT 1 FROM messages WHERE thread_id=$1 AND trash_origin IS NULL
          ) THEN NULL ELSE COALESCE(trashed_at,NOW()) END WHERE id=$1 AND user_id=$2`, [m.thread_id, user]);
        changed = true;
      } finally {
        busy.delete(key);
      }
    }
    this.cursors.set(account, cursor);
    return changed;
  }
}
