import { db, kvGet, kvSet } from './db.js';
import { tg, escapeHtml } from '../telegram/api.js';

/** Recipient groups the admin can pick from. */
export const TARGETS = {
  users: '👥 Foydalanuvchilar',
  groups: '💬 Guruhlar',
  all: '🌐 Hammaga',
};

const stateKey = (ownerId) => `bc:${ownerId}`;
export const getBroadcast = (ownerId) => kvGet(stateKey(ownerId), null);
export const setBroadcast = (ownerId, state) => kvSet(stateKey(ownerId), state);
export const clearBroadcast = (ownerId) => kvSet(stateKey(ownerId), null);

const attr = (s) => escapeHtml(s).replace(/"/g, '&quot;');

/**
 * Admin text markup → Telegram HTML.
 * Raw HTML is kept as it is; otherwise **bold**, __italic__, ~~strike~~,
 * ||spoiler|| and `code` are converted after escaping.
 */
export function formatHtml(raw) {
  const s = String(raw ?? '');
  if (/<\/?(b|strong|i|em|u|ins|s|del|strike|a|code|pre|blockquote|span)\b/i.test(s)) return s;
  let out = escapeHtml(s);
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  out = out.replace(/__([^_\n]+)__/g, '<i>$1</i>');
  out = out.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
  out = out.replace(/\|\|([^|\n]+)\|\|/g, '<span class="tg-spoiler">$1</span>');
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  return out;
}

/** Keeps the formatting the admin made in the Telegram composer (bold, caps…). */
export function formatWithEntities(text, entities = []) {
  const raw = String(text ?? '');
  if (!entities?.length) return formatHtml(raw);
  let out = '';
  let cursor = 0;
  const list = [...entities].sort((a, b) => a.offset - b.offset || b.length - a.length);
  for (const e of list) {
    const start = Math.max(cursor, e.offset);
    const end = Math.min(raw.length, e.offset + e.length);
    if (end <= start) continue;
    out += formatHtml(raw.slice(cursor, start));
    let inner = formatHtml(raw.slice(start, end));
    if (e.type === 'bold') inner = `<b>${inner}</b>`;
    else if (e.type === 'italic') inner = `<i>${inner}</i>`;
    else if (e.type === 'underline') inner = `<u>${inner}</u>`;
    else if (e.type === 'strikethrough') inner = `<s>${inner}</s>`;
    else if (e.type === 'spoiler') inner = `<span class="tg-spoiler">${inner}</span>`;
    else if (e.type === 'code') inner = `<code>${inner}</code>`;
    else if (e.type === 'pre') inner = `<pre>${inner}</pre>`;
    else if (e.type === 'text_link' && e.url) inner = `<a href="${attr(e.url)}">${inner}</a>`;
    out += inner;
    cursor = end;
  }
  out += formatHtml(raw.slice(cursor));
  return out;
}

/** Builds the inline keyboard: admin buttons + the fixed “write to admin” button. */
export function buildKeyboard(buttons = [], support = false) {
  const rows = [];
  let hasSupport = false;
  for (const row of buttons ?? []) {
    const items = (Array.isArray(row) ? row : [row])
      .filter(Boolean)
      .map((b) => ({
        text: b.text,
        ...(b.url ? { url: b.url } : { callback_data: b.callback_data || 'noop' }),
        ...(b.style ? { style: b.style } : {}),
      }));
    if (items.some((b) => b.callback_data === 'sup:w')) hasSupport = true;
    if (items.length) rows.push(items);
  }
  if (support && !hasSupport) rows.push([{ text: '✍️ Adminga yozish', callback_data: 'sup:w', style: 'primary' }]);
  return rows.length ? { inline_keyboard: rows } : undefined;
}

export async function recipients(target) {
  const users = [];
  const groups = [];
  if (target === 'users' || target === 'all') {
    const rows = await db().all(
      `SELECT DISTINCT user_id FROM (
         SELECT user_id FROM members WHERE is_member = 1
         UNION SELECT user_id FROM users
       ) t`,
    );
    users.push(...rows.map((r) => r.user_id));
  }
  if (target === 'groups' || target === 'all') {
    const rows = await db().all("SELECT chat_id FROM chats WHERE type <> 'private'");
    groups.push(...rows.map((r) => r.chat_id));
  }
  return { users, groups };
}

/** Sends the prepared message to every recipient. Returns counters. */
export async function deliver(state) {
  const { users, groups } = await recipients(state.target);
  const targets =
    state.target === 'users' ? users : state.target === 'groups' ? groups : [...users, ...groups];
  const markup = buildKeyboard(state.buttons ?? [], state.support);
  const extra = markup ? { reply_markup: markup } : {};
  let sent = 0;
  let failed = 0;
  for (const chatId of targets) {
    try {
      if (state.kind === 'media') {
        await tg.copyMessage(chatId, state.sourceChatId, state.sourceMessageId, extra);
      } else {
        await tg.sendMessage(chatId, state.text || ' ', extra);
      }
      sent += 1;
    } catch {
      failed += 1;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  return { sent, failed, total: targets.length };
}
