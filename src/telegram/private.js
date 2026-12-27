import { db } from '../core/db.js';
import { getSettings, patchSettings } from '../core/settings.js';
import { tg, escapeHtml } from './api.js';
import { t } from '../core/i18n.js';
import { isOwner } from '../config.js';
import { panelUrl } from '../core/links.js';
import { getCaptcha, dropCaptchaRow, markVerified, makeCaptcha, saveCaptcha } from '../core/gate.js';
import { unmute, mute } from '../core/punish.js';
import {
  handleOwnerMessage,
  handleBroadcastContent,
  handleStaffInput,
  ownerMenu,
} from '../handlers/owner.js';
import { isBotStaff } from '../core/staff.js';
import {
  SUPPORT_BUTTON,
  SUPPORT_TEXT,
  isWriting,
  startWriting,
  stopWriting,
  forwardToOwner,
  deliverAdminReply,
  rememberUser,
} from '../core/support.js';

const GUEST_TEXT =
  '👋 Salom! Bu bot guruhlarni boshqaradi.\n\n' +
  'Savolingiz bo‘lsa, pastdagi <b>✍️ Adminga yozish</b> tugmasini bosing — xabaringiz adminga yetadi va javobini shu yerda olasiz.';

const WRITE_TEXT =
  '✍️ <b>Adminga murojaat</b>\n\n' +
  'Xabaringizni shu chatga yozing — u adminga yetadi va javobini shu yerda olasiz.\n\n' +
  'Bekor qilish: /cancel';

/** The button sits under the input field, always in reach. */
const supportKeyboard = {
  keyboard: [[{ text: SUPPORT_TEXT }]],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: 'Xabaringizni yozing…',
};

async function handleGuest(message, lang) {
  const chatId = message.chat.id;
  const text = String(message.text ?? '').trim();
  if (await isWriting(message.from.id)) {
    if (/^\/(cancel|bekor)\b/i.test(text)) {
      await stopWriting(message.from.id);
      await tg.sendMessage(chatId, '❌ Bekor qilindi.', { reply_markup: supportKeyboard });
      return;
    }
    if (!/^\/(start|help)\b/i.test(text) && text !== SUPPORT_TEXT) {
      await forwardToOwner(message);
      await tg.sendMessage(chatId, '✅ Xabaringiz adminga yuborildi. Javob shu chatga keladi.', {
        reply_markup: supportKeyboard,
      });
      return;
    }
  }
  if (text === SUPPORT_TEXT) {
    await startWriting(message.from.id);
    await tg.sendMessage(chatId, WRITE_TEXT, { reply_markup: supportKeyboard });
    return;
  }
  await tg.sendMessage(chatId, GUEST_TEXT, { reply_markup: supportKeyboard });
  void lang;
}

export async function myChats(userId) {
  const rows = await db().all(
    `SELECT c.chat_id, c.title FROM chat_admins a JOIN chats c ON c.chat_id = a.chat_id
     WHERE a.user_id = ? ORDER BY c.updated_at DESC`,
    [String(userId)],
  );
  if (rows.length) return rows;
  if (!isOwner(userId)) return rows;
  return db().all(
    'SELECT chat_id, title FROM chats WHERE type <> ? ORDER BY updated_at DESC LIMIT 20',
    ['private'],
  );
}

export async function handlePrivate(message) {
  const chatId = message.chat.id;
  const settings = await getSettings(chatId);
  const lang = settings.lang;
  const text = String(message.text ?? '');

  const pending = await db().all(
    'SELECT chat_id, answer, expires_at FROM captcha WHERE user_id = ? ORDER BY expires_at DESC',
    [String(message.from.id)],
  );
  if (pending.length) {
    const row = pending[0];
    if (Number(row.expires_at) * 1000 < Date.now()) {
      await dropCaptchaRow(row.chat_id, message.from.id);
      await tg.sendMessage(chatId, t(lang, 'captcha_fail'));
      return;
    }
    const ok = text.trim().toLowerCase() === String(row.answer).trim().toLowerCase();
    if (ok) {
      await dropCaptchaRow(row.chat_id, message.from.id);
      await markVerified(row.chat_id, message.from.id);
      await unmute(row.chat_id, { id: message.from.id }, { silent: true }).catch(() => {});
      await tg.sendMessage(chatId, t(lang, 'captcha_ok'));
    } else {
      const fresh = makeCaptcha(settings.captcha?.type ?? 'math');
      await saveCaptcha(row.chat_id, message.from.id, fresh, settings.captcha?.timeoutSeconds ?? 120);
      await tg.sendMessage(chatId, `${t(lang, 'captcha_bad', { left: String((settings.captcha?.maxTries ?? 3) - 1) })}\n${fresh.question}`);
    }
    return;
  }

  // Guests can only write to the admin. The owner and the staff admins get the panel.
  const owner = isOwner(message.from.id);
  if (!owner && !(await isBotStaff(message.from.id).catch(() => false))) {
    await rememberUser(message.from).catch(() => {});
    await handleGuest(message, lang).catch((err) => console.error('guest', err?.message));
    return;
  }

  await rememberUser(message.from).catch(() => {});

  // The admin answers a guest by replying to the forwarded message.
  if (message.reply_to_message && (await deliverAdminReply(message).catch(() => false))) return;

  // «➕ Admin qo‘shish» waits for the next message: it is the new admin's ID.
  if (owner && (await handleStaffInput(message).catch(() => false))) return;

  if (/^[/!][a-zA-Z]/.test(text.trim())) {
    const handled = await handleOwnerMessage(message).catch((err) => {
      console.error('owner command', err?.message);
      return false;
    });
    if (handled) return;
  }

  // A prepared broadcast takes the next message as its content.
  const captured = await handleBroadcastContent(message).catch((err) => {
    console.error('broadcast', err?.message);
    return false;
  });
  if (captured) return;

  if (!text.trim()) {
    await tg.sendMessage(chatId, t(lang, 'unknown_command')).catch(() => {});
    return;
  }

  const langMatch = text.match(/^\/(?:lang|uz|ru|en)(?:\s+(uz|ru|en))?/);
  if (langMatch) {
    const code = langMatch[1] ?? text.slice(1, 3);
    if (['uz', 'ru', 'en'].includes(code)) {
      await patchSettings(chatId, { lang: code });
      await tg.sendMessage(chatId, t(code, 'hello'));
      return;
    }
  }

  await tg.sendMessage(chatId, t(lang, 'unknown_command'));
}

/** Shown when the admin opens the panel from the group menu. */
export async function sendOwnerMenu(chatId, userId = chatId) {
  const menu = await ownerMenu(0, userId);
  return tg.sendMessage(chatId, menu.text, {
    reply_markup: menu.reply_markup,
  });
}

export async function ensureGateMessage(chatId, user, settings) {
  const fresh = makeCaptcha(settings.captcha?.type ?? 'math');
  await saveCaptcha(chatId, user.id, fresh, settings.captcha?.timeoutSeconds ?? 120);
  await mute(chatId, user, 0, { reason: 'captcha', silent: true }).catch(() => {});
  return tg.sendMessage(chatId, t(settings.lang, 'captcha_q', {
    question: fresh.question,
    timeout: settings.captcha?.timeoutSeconds ?? 120,
  }));
}

export const helpUrl = (chatId = '') => panelUrl(chatId);
export const htmlEscape = escapeHtml;
export const getCaptchaRow = getCaptcha;
