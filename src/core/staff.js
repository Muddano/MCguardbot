import { db, now, kvGet, kvSet } from './db.js';
import { isOwner } from '../config.js';
import { tg } from '../telegram/api.js';

/**
 * Bot admins (staff). The owner (ADMIN_IDS) always has every right and cannot
 * be removed. Everyone else gets an explicit list of permissions.
 */
export const PERMS = [
  { key: 'all_groups', label: 'Hamma guruhlarni boshqarish' },
  { key: 'own_groups', label: 'Faqat o‘zi admin bo‘lgan guruhlar' },
  { key: 'send_users', label: 'Foydalanuvchilarga xabar yuborish' },
  { key: 'send_groups', label: 'Guruhlarga xabar yuborish' },
  { key: 'stats', label: 'Statistikani ko‘rish' },
  { key: 'invites', label: 'Taklif havolalari' },
];

export const PERM_KEYS = PERMS.map((p) => p.key);
export const DEFAULT_PERMS = ['own_groups'];
export const perlLabel = (key) => PERMS.find((p) => p.key === key)?.label ?? key;

const parse = (value) => {
  try {
    const list = JSON.parse(value ?? '[]');
    return Array.isArray(list) ? list.filter((k) => PERM_KEYS.includes(k)) : [];
  } catch {
    return [];
  }
};

export const getStaff = (id) => db().get('SELECT user_id, name, perms, added_by, created_at FROM staff WHERE user_id = ?', [String(id)]);

export async function listStaff() {
  const rows = await db().all('SELECT user_id, name, perms, added_by, created_at FROM staff ORDER BY created_at');
  return rows.map((r) => ({ ...r, perms: parse(r.perms) }));
}

export const isBotStaff = async (id) => Boolean(id) && (await getStaff(id)) !== null;

export async function permsOf(id) {
  if (isOwner(id)) return [...PERM_KEYS];
  const row = await getStaff(id);
  return row ? parse(row.perms) : [];
}

export async function hasPerm(id, perm) {
  if (isOwner(id)) return true;
  if (!perm) return isBotStaff(id);
  return (await permsOf(id)).includes(perm);
}

export async function addStaff(id, { name = '', perms = DEFAULT_PERMS, addedBy = '' } = {}) {
  const clean = (perms ?? []).filter((k) => PERM_KEYS.includes(k));
  await db().run(
    `INSERT INTO staff (user_id, name, perms, added_by, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET
       name = CASE WHEN excluded.name = '' THEN staff.name ELSE excluded.name END,
       perms = excluded.perms`,
    [String(id), String(name ?? ''), JSON.stringify(clean), String(addedBy ?? ''), now()],
  );
  return getStaff(id);
}

export async function removeStaff(id) {
  await db().run('DELETE FROM staff WHERE user_id = ?', [String(id)]);
}

/** Flip one permission on or off. Returns the new list, or null for no such admin. */
export async function togglePerm(id, perm) {
  if (!PERM_KEYS.includes(perm)) return null;
  const row = await getStaff(id);
  if (!row) return null;
  const current = parse(row.perms);
  const next = current.includes(perm) ? current.filter((k) => k !== perm) : [...current, perm];
  await db().run('UPDATE staff SET perms = ? WHERE user_id = ?', [JSON.stringify(next), String(id)]);
  return next;
}

/** A staff member may touch this group only if their permissions allow it. */
export async function canManageGroup(id, chatId) {
  if (isOwner(id)) return true;
  if (await hasPerm(id, 'all_groups')) return true;
  if (!(await hasPerm(id, 'own_groups'))) return false;
  const own = await db().get('SELECT user_id FROM chat_admins WHERE chat_id = ? AND user_id = ?', [
    String(chatId),
    String(id),
  ]);
  if (own) return true;
  try {
    const m = await tg.getChatMember(chatId, Number(id));
    return ['administrator', 'creator', 'owner'].includes(m.status);
  } catch {
    return false;
  }
}

/** Groups this staff member sees in the bot panel and on the site. */
export async function myGroups(id) {
  const all = await db().all("SELECT chat_id, title, type FROM chats WHERE type <> 'private' ORDER BY updated_at DESC");
  if (isOwner(id) || (await hasPerm(id, 'all_groups'))) return all;
  const out = [];
  for (const chat of all) if (await canManageGroup(id, chat.chat_id)) out.push(chat);
  return out;
}

/** Targets this staff member may broadcast to. */
export async function broadcastTargets(id) {
  if (isOwner(id)) return ['users', 'groups', 'all'];
  const users = await hasPerm(id, 'send_users');
  const groups = await hasPerm(id, 'send_groups');
  if (users && groups) return ['users', 'groups', 'all'];
  if (users) return ['users'];
  if (groups) return ['groups'];
  return [];
}

// ---- "Add admin" input mode: the next private message carries the ID ----
const addKey = (owner) => `staffadd:${owner}`;
export const startAddAdmin = (owner) => kvSet(addKey(owner), 1);
export const stopAddAdmin = (owner) => kvSet(addKey(owner), 0);
export const isAddingAdmin = async (owner) => Number(await kvGet(addKey(owner), 0)) === 1;
