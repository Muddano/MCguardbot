import { db, kvGet, kvSet, now } from './db.js';
import { tg, escapeHtml } from '../telegram/api.js';
import { ownerId } from '../config.js';

/** The one button every user gets to reach the bot admin. */
export const SUPPORT_TEXT = '✍️ Adminga yozish';
export const SUPPORT_BUTTON = { text: SUPPORT_TEXT, callback_data: 'sup:w' };

const key = (id) => `sup:${id}`;
export const isWriting = async (id) => Number(await kvGet(key(id), 0)) === 1;
export const startWriting = (id) => kvSet(key(id), 1);
export const stopWriting = (id) => kvSet(key(id), 0);

/** Remember everyone who talks to the bot, so broadcasts reach them too. */
export async function rememberUser(from) {
  if (!from?.id || from.is_bot) return;
  await db().run(
    `INSERT INTO users (user_id, username, first_name, lang, last_seen) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET
       username = CASE WHEN excluded.username = '' THEN users.username ELSE excluded.username END,
       first_name = CASE WHEN excluded.first_name = '' THEN users.first_name ELSE excluded.first_name END,
       last_seen = excluded.last_seen`,
    [String(from.id), from.username ?? '', from.first_name ?? '', from.language_code ?? '', now()],
  );
}

export const supportPromptText =
  '✍️ <b>Adminga murojaat</b>\n\n' +
  'Xabaringizni shu chatga yozing — u adminga yetadi va javobini shu yerda olasiz.\n\n' +
  'Bekor qilish: /cancel';

export async function promptSupport(chatId, userId) {
  await startWriting(userId);
  return tg.sendMessage(chatId, supportPromptText, {
    reply_markup: { inline_keyboard: [[{ text: '❌ Bekor qilish', callback_data: 'sup:x' }]] },
  });
}

/** Guest message → admin chat. The admin answers with a normal reply. */
export async function forwardToOwner(message) {
  const owner = ownerId();
  if (!owner) return false;
  const from = message.from;
  const name = escapeHtml([from.first_name, from.last_name].filter(Boolean).join(' ') || 'Foydalanuvchi');
  const uname = from.username ? `@${escapeHtml(from.username)}` : 'username yo‘q';
  await tg.sendMessage(
    owner,
    `📩 <b>Yangi xabar</b>\n👤 ${name} (${uname})\n🆔 <code>${from.id}</code>\n\n` +
      '↩️ Javob berish uchun shu xabarga <b>reply</b> qiling.',
  );
  const copied = await tg.copyMessage(owner, message.chat.id, message.message_id).catch(() => null);
  if (copied?.message_id) {
    await db().run(
      `INSERT INTO support (owner_chat, message_id, user_id, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (owner_chat, message_id) DO UPDATE SET user_id = excluded.user_id`,
      [String(owner), copied.message_id, String(from.id), now()],
    );
  }
  return true;
}

/** Admin replies to a forwarded guest message → copy the reply back to the guest. */
export async function deliverAdminReply(message) {
  if (!message.reply_to_message) return false;
  const row = await db().get('SELECT user_id FROM support WHERE owner_chat = ? AND message_id = ?', [
    String(message.chat.id),
    message.reply_to_message.message_id,
  ]);
  if (!row) return false;
  await tg.copyMessage(Number(row.user_id), message.chat.id, message.message_id).catch(() => {});
  await tg
    .sendMessage(message.chat.id, `✅ Javob yuborildi: <code>${escapeHtml(row.user_id)}</code>`)
    .catch(() => {});
  return true;
}

/** Callbacks: sup:w (start writing), sup:x (cancel). */
export async function handleSupportCallback(query, action) {
  const answer = (text = '', alert = false) => tg.answerCallback(query.id, text, alert).catch(() => {});
  const uid = query.from.id;
  if (action === 'x') {
    await stopWriting(uid);
    await answer('Bekor qilindi');
    if (query.message?.message_id) {
      await tg.editMessageText(query.message.chat.id, query.message.message_id, '❌ Bekor qilindi.').catch(() => {});
    }
    return;
  }
  try {
    await promptSupport(uid, uid);
    await answer('Xabaringizni yozing');
  } catch {
    await answer('Avval botga shaxsiy chatda /start bosing, keyin yozing.', true);
  }
}
