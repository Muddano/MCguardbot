import { db } from '../core/db.js';
import { getSettings, forgetChat } from '../core/settings.js';
import { tg, escapeHtml } from '../telegram/api.js';
import { isOwner, ownerId } from '../config.js';
import {
  PERMS,
  DEFAULT_PERMS,
  listStaff,
  getStaff,
  isBotStaff,
  permsOf,
  hasPerm,
  addStaff,
  removeStaff,
  togglePerm,
  canManageGroup,
  myGroups,
  broadcastTargets,
  startAddAdmin,
  stopAddAdmin,
  isAddingAdmin,
} from '../core/staff.js';
import { panelUrl } from '../core/links.js';
import { getInviteLink, resetInviteLink, revokeAllLinks } from '../core/invite.js';
import {
  TARGETS,
  getBroadcast,
  setBroadcast,
  clearBroadcast,
  formatWithEntities,
  buildKeyboard,
  recipients,
  deliver,
} from '../core/broadcast.js';
import { parseButtons, buttonsGuide } from '../core/buttons.js';

const PAGE = 8;

export const isBotAdmin = (id) => isOwner(id);

async function groupList(userId = ownerId()) {
  return myGroups(userId);
}

async function titleOf(chatId) {
  const row = await db().get('SELECT title FROM chats WHERE chat_id = ?', [String(chatId)]);
  return row?.title || String(chatId);
}

function pager(list, page) {
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const p = Math.min(Math.max(0, Number(page) || 0), pages - 1);
  return { p, pages, slice: list.slice(p * PAGE, p * PAGE + PAGE) };
}

export async function ownerMenu(page = 0, userId = ownerId()) {
  const list = await groupList(userId);
  const { p, pages, slice } = pager(list, page);
  const rows = slice.map((c) => [
    { text: `💬 ${c.title || c.chat_id}`, callback_data: `own:g:${c.chat_id}` },
  ]);
  if (pages > 1 || p > 0) {
    const nav = [];
    if (p > 0) nav.push({ text: '⬅️', callback_data: `own:m:${p - 1}` });
    nav.push({ text: `${p + 1}/${pages}`, callback_data: 'own:noop' });
    if (p < pages - 1) nav.push({ text: '➡️', callback_data: `own:m:${p + 1}` });
    rows.push(nav);
  }
  const canSend = (await broadcastTargets(userId)).length > 0;
  if (canSend) rows.push([{ text: '📨 Xabar yuborish', callback_data: 'own:bc:start' }]);
  if (await hasPerm(userId, 'stats')) rows.push([{ text: '📊 Statistika', callback_data: 'own:stats' }]);
  if (isOwner(userId)) rows.push([{ text: '👥 Adminlar va ruxsatlar', callback_data: 'own:st' }]);

  if (!isOwner(userId)) {
    const mine = await permsOf(userId);
    const text = [
      '🛡 <b>Admin panel</b>',
      '',
      'Sizning ruxsatlaringiz:',
      ...PERMS.filter((p) => mine.includes(p.key)).map((p) => `• ${p.label}`),
      '',
      `💬 Guruhlar: <b>${list.length}</b> ta`,
      'Guruhni tanlang yoki <code>/link &lt;id yoki @username&gt;</code>',
    ].join('\n');
    return { text, reply_markup: { inline_keyboard: rows } };
  }

  const text = [
    '👑 <b>Admin panel</b>',
    '',
    '<b>Filtr va himoya</b>',
    '• So‘kinish va haqorat (uz, ru, en) — matn, rasm yozuvi, so‘rovda ham',
    '• Havola va reklama filtri + oq ro‘yxat',
    '• Kanalga majburiy obuna, captcha, antiflood, raid rejim',
    '• Soxta admin, usernamesiz, bot akkauntlar, skam havolalar',
    '• Shikoyat: <code>/report</code> yoki <code>!report</code>',
    '',
    '<b>Choralar</b>',
    '• warn, mute, kick, ban, unban, unmute, lock, unlock, purge',
    '• 3 ta ogohlantirish → avtomatik ban',
    '• Maxsus so‘zlar (o‘zingiz tanlagan chora) va log kanali',
    '',
    '<b>Shu panel</b>',
    '• Guruh kartasi, taklif havolasi: <code>/link</code>, <code>/newlink</code>, <code>/revokelink</code>',
    '• Xabar yuborish: <code>/send</code> — foydalanuvchilar, guruhlar, hammaga',
    '• Tugmalar: <code>/btn</code> — har qator tugma, <code>|</code> bilan bo‘lish, rang',
    '• Statistika: <code>/stats</code>, chiqish: <code>/leave</code>',
    '',
    `💬 Bot ulangan guruhlar: <b>${list.length}</b> ta`,
    'Guruhni tanlang yoki <code>/link &lt;id yoki @username&gt;</code>',
  ].join('\n');
  return { text, reply_markup: { inline_keyboard: rows } };
}

export async function groupCard(chatId, userId = ownerId()) {
  const id = String(chatId);
  if (!(await canManageGroup(userId, id))) {
    return {
      text: '❌ Bu guruhni boshqarish sizga ruxsat etilmagan.',
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Orqaga', callback_data: 'own:m:0' }]] },
    };
  }
  const row = await db().get('SELECT title, type FROM chats WHERE chat_id = ?', [id]);
  let members = 0;
  try {
    members = await tg.getChatMemberCount(id);
  } catch {
    members = 0;
  }
  const s = await getSettings(id);
  const lines = [
    `💬 <b>${escapeHtml(row?.title || id)}</b>`,
    `🆔 <code>${escapeHtml(id)}</code>`,
    `👥 A’zolar: <b>${members || '—'}</b>`,
    `🛡 Haqorat filtri: ${s.profanity?.on ? `yoqilgan (${s.profanity.action})` : 'o‘chiq'}`,
    `🔗 Havola filtri: ${s.links?.on ? `yoqilgan (${s.links.action})` : 'o‘chiq'}`,
    `🌊 Anti-flood: ${s.antiflood?.on ? `yoqilgan (${s.antiflood.action})` : 'o‘chiq'}`,
    `⚠️ Warn limiti: ${s.warns?.limit ?? 3}`,
  ];
  const keyboard = [
    [{ text: '🔗 Havolani olish', callback_data: `own:lnk:${id}` }],
    [
      { text: '♻️ Yangi havola', callback_data: `own:new:${id}` },
      { text: '🗑 Havolalarni bekor qilish', callback_data: `own:rev:${id}` },
    ],
    [{ text: '🌐 Veb-panel', url: panelUrl(id) }],
    [{ text: '🚪 Botni chiqarish', callback_data: `own:leave:${id}` }],
    [{ text: '⬅️ Orqaga', callback_data: 'own:m:0' }],
  ];
  return { text: lines.join('\n'), reply_markup: { inline_keyboard: keyboard } };
}

export async function linkMessage(chatId, { refresh = false } = {}) {
  const id = String(chatId);
  const title = await titleOf(id);
  const res = refresh ? await resetInviteLink(id) : await getInviteLink(id);
  if (!res.ok) {
    return {
      text:
        `❌ <b>${escapeHtml(title)}</b>\nHavola yaratilmadi.\n\n` +
        `Sabab: <code>${escapeHtml(res.error)}</code>\n\n` +
        'Botni guruhga admin qiling va «Foydalanuvchilarni taklif qilish» huquqini bering.',
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Orqaga', callback_data: `own:g:${id}` }]] },
    };
  }
  const rows = [];
  if (/^https?:\/\//i.test(res.link)) rows.push([{ text: '🔗 Havolani ochish', url: res.link }]);
  rows.push([
    { text: '♻️ Yangi havola', callback_data: `own:new:${id}` },
    { text: '🗑 Bekor qilish', callback_data: `own:rev:${id}` },
  ]);
  rows.push([{ text: '⬅️ Orqaga', callback_data: `own:g:${id}` }]);
  return {
    text:
      `🔗 <b>${escapeHtml(title)}</b>\n\n` +
      `${escapeHtml(res.link)}\n\n` +
      `<code>${escapeHtml(res.link)}</code>`,
    reply_markup: { inline_keyboard: rows },
  };
}

export async function statsMessage() {
  const count = async (sql, params = []) => Number((await db().get(sql, params))?.n ?? 0);
  const chats = await count("SELECT COUNT(*) AS n FROM chats WHERE type <> 'private'");
  const members = await count('SELECT COUNT(*) AS n FROM members WHERE is_member = 1');
  const bans = await count("SELECT COUNT(*) AS n FROM punishments WHERE kind = 'ban' AND active = 1");
  const warns = await count('SELECT COUNT(*) AS n FROM warns WHERE active = 1');
  const filters = await count('SELECT COUNT(*) AS n FROM filters');
  const dayAgo = Math.floor(Date.now() / 1000) - 86400;
  const today = await count('SELECT COUNT(*) AS n FROM messages WHERE created_at >= ?', [dayAgo]);
  const text = [
    '📊 <b>Statistika</b>',
    '',
    `💬 Guruhlar: <b>${chats}</b>`,
    `👥 A’zolar: <b>${members}</b>`,
    `🚫 Faol banlar: <b>${bans}</b>`,
    `⚠️ Faol ogohlantirishlar: <b>${warns}</b>`,
    `📝 Maxsus filtrlar: <b>${filters}</b>`,
    `📨 Oxirgi 24 soatdagi xabarlar: <b>${today}</b>`,
  ].join('\n');
  return {
    text,
    reply_markup: { inline_keyboard: [[{ text: '⬅️ Orqaga', callback_data: 'own:m:0' }]] },
  };
}

async function leaveConfirm(chatId) {
  const id = String(chatId);
  return {
    text: `🚪 Bot <b>${escapeHtml(await titleOf(id))}</b> guruhidan chiqsinmi?`,
    reply_markup: {
      inline_keyboard: [
        [
          { text: '✅ Ha', callback_data: `own:leave2:${id}` },
          { text: '❌ Yo‘q', callback_data: `own:g:${id}` },
        ],
      ],
    },
  };
}

async function resolveChat(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  if (/^-?\d+$/.test(raw)) return raw;
  const byTitle = await db().get('SELECT chat_id FROM chats WHERE lower(title) = ? LIMIT 1', [raw.toLowerCase()]);
  if (byTitle) return byTitle.chat_id;
  const username = raw
    .replace(/^https?:\/\//i, '')
    .replace(/^t\.me\//i, '')
    .replace(/^@/, '')
    .split(/[/?#]/)[0];
  return username ? `@${username}` : null;
}

async function showTo(chatId, payload) {
  return tg.sendMessage(chatId, payload.text, { reply_markup: payload.reply_markup }).catch(() => null);
}

const contentPrompt = (target) =>
  `📨 <b>${TARGETS[target]}</b> ga xabar\n\n` +
  'Endi xabarni yuboring — matn, rasm, video yoki fayl.\n\n' +
  '<b>Formatlash:</b>\n' +
  '• <code>**qalin**</code> — <b>qalin</b>\n' +
  '• <code>__kursiv__</code> — <i>kursiv</i>\n' +
  '• <code>~~chizilgan~~</code>, <code>||yashirin||</code>, <code>`kod`</code>\n' +
  '• HTML ham mumkin: <code>&lt;b&gt;matn&lt;/b&gt;</code>\n\n' +
  'Tugma qo‘shish: /btn buyrug‘i yoki pastdagi «🧩 Tugmalar qo‘shish» tugmasi.';

export async function broadcastPanel(owner) {
  const state = await getBroadcast(owner);
  const targets = await broadcastTargets(owner);
  if (!targets.length) {
    return {
      text: '❌ Sizda xabar yuborish ruxsati yo‘q.',
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Orqaga', callback_data: 'own:m:0' }]] },
    };
  }
  if (!state || !state.target || !targets.includes(state.target)) {
    const pick = { users: '👥 Foydalanuvchilar', groups: '💬 Guruhlar', all: '🌐 Hammaga' };
    const kb = [];
    const sides = targets.filter((t) => t !== 'all');
    if (sides.length) {
      kb.push(
        sides.map((t) => ({ text: pick[t], callback_data: `own:bc:${t === 'users' ? 'u' : 'g'}` })),
      );
    }
    if (targets.includes('all')) kb.push([{ text: '🌐 Hammaga', callback_data: 'own:bc:a' }]);
    kb.push([{ text: '⬅️ Orqaga', callback_data: 'own:m:0' }]);
    return {
      text: '📨 <b>Xabar yuborish</b>\n\nKimga yuboramiz?',
      reply_markup: { inline_keyboard: kb },
    };
  }
  if (state.stage !== 'ready') {
    return {
      text: contentPrompt(state.target),
      reply_markup: { inline_keyboard: [[{ text: '❌ Bekor qilish', callback_data: 'own:bc:x' }]] },
    };
  }
  const { users, groups } = await recipients(state.target);
  const total = users.length + groups.length;
  const btns = (state.buttons ?? []).flat().length;
  return {
    text:
      `📨 <b>${TARGETS[state.target]}</b> — ${total} ta chat\n\n` +
      `🧩 Tugmalar: ${btns} ta\n` +
      `✍️ «Adminga yozish» tugmasi: ${state.support ? 'yoniq' : 'o‘chiq'}\n\n` +
      'Xabar yuqorida ko‘rsatilgan. Yuboramizmi?',
    reply_markup: {
      inline_keyboard: [
        [{ text: `✅ Yuborish (${total})`, callback_data: 'own:bc:go' }],
        [
          { text: '🧩 Tugmalar qo‘shish', callback_data: 'own:bc:btn' },
          { text: `✍️ Admin tugmasi: ${state.support ? 'ON' : 'OFF'}`, callback_data: 'own:bc:sup' },
        ],
        ...(btns ? [[{ text: '🧹 Tugmalarni tozalash', callback_data: 'own:btns' }]] : []),
        [
          { text: '📝 Matnni almashtirish', callback_data: 'own:bc:re' },
          { text: '❌ Bekor', callback_data: 'own:bc:x' },
        ],
      ],
    },
  };
}

async function sendPreview(chatId, state) {
  const markup = buildKeyboard(state.buttons ?? [], state.support);
  const extra = markup ? { reply_markup: markup } : {};
  if (state.kind === 'media') {
    await tg.copyMessage(chatId, state.sourceChatId, state.sourceMessageId, extra);
  } else {
    await tg.sendMessage(chatId, state.text || ' ', extra);
  }
}

async function refreshBroadcast(owner, state) {
  await sendPreview(owner, state);
  const panel = await broadcastPanel(owner);
  await tg.sendMessage(owner, panel.text, { reply_markup: panel.reply_markup });
}

/** Guide the admin sees before sending the button block — users never get it. */
export function buttonsPanel() {
  return {
    text: buttonsGuide,
    reply_markup: {
      inline_keyboard: [
        [{ text: '🧹 Tugmalarni tozalash', callback_data: 'own:btns' }],
        [{ text: '⬅️ Orqaga', callback_data: 'own:bc:start' }],
      ],
    },
  };
}

/** Button block from the admin → stored and shown in a fresh preview. */
async function saveButtonBlock(owner, rawText) {
  const { rows, errors } = parseButtons(rawText);
  if (errors.length) {
    await tg.sendMessage(owner, `⚠️ Tushunarsiz qator:\n• ${errors.join('\n• ')}`).catch(() => {});
  }
  const state = await getBroadcast(owner);
  if (!rows.length || !state || state.stage === 'content') return false;
  const next = { ...state, stage: 'ready', buttons: [...(state.buttons ?? []), ...rows] };
  await setBroadcast(owner, next);
  await refreshBroadcast(owner, next);
  return true;
}

/** The next message the admin sends after /send becomes the broadcast content. */
export async function handleBroadcastContent(message) {
  const owner = message.from?.id;
  if (!owner) return false;
  const state = await getBroadcast(owner);
  if (!state) return false;
  if (state.stage === 'buttons') {
    if (!message.text) return false;
    await saveButtonBlock(owner, message.text);
    return true;
  }
  if (state.stage !== 'content') return false;
  const media = ['photo', 'video', 'document', 'animation', 'audio', 'voice', 'sticker'].find((k) => message[k]);
  if (!message.text && !media) return false;
  const next = {
    ...state,
    stage: 'ready',
    kind: message.text ? 'text' : 'media',
    text: message.text ? formatWithEntities(message.text, message.entities) : '',
    sourceChatId: message.chat.id,
    sourceMessageId: message.message_id,
    buttons: state.buttons ?? [],
  };
  await setBroadcast(owner, next);
  await refreshBroadcast(owner, next);
  return true;
}

export const ADD_ADMIN_TEXT =
  '➕ <b>Yangi admin</b>\n\n' +
  'Yangi adminning Telegram ID raqamini yuboring.\n' +
  'Yoki uning xabarini shu chatga forward qiling.\n\n' +
  'Keyin unga kerakli ruxsatlarni tanlaysiz.\n' +
  'Bekor qilish: /cancel';

/** List of staff admins; only the owner sees this panel. */
export async function staffPanel() {
  const list = await listStaff();
  const rows = list.map((s) => [
    { text: `👤 ${s.name || s.user_id}`, callback_data: `own:sa:${s.user_id}` },
  ]);
  return {
    text: [
      '👥 <b>Adminlar va ruxsatlar</b>',
      '',
      'Siz bosh adminsiz — barcha huquqlar sizda.',
      'Yangi admin qo‘shish uchun quyidagi tugmani bosing.',
      'Har bir adminning ruxsatini uning kartasida yoqib-o‘chirasiz.',
      '',
      `Adminlar: <b>${list.length}</b> ta`,
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [{ text: '➕ Admin qo‘shish', callback_data: 'own:sx' }],
        ...rows,
        [{ text: '⬅️ Orqaga', callback_data: 'own:m:0' }],
      ],
    },
  };
}

/** One admin with a toggle for each permission. */
async function staffCard(userId) {
  const row = await getStaff(userId);
  if (!row) {
    return {
      text: '❌ Bu admin topilmadi.',
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Orqaga', callback_data: 'own:st' }]] },
    };
  }
  const mine = await permsOf(userId);
  const kb = PERMS.map((p) => [
    { text: `${mine.includes(p.key) ? '✅' : '⬜️'} ${p.label}`, callback_data: `own:sp:${userId}:${p.key}` },
  ]);
  return {
    text: [
      `👤 <b>${escapeHtml(row.name || String(userId))}</b>`,
      `🆔 <code>${escapeHtml(String(userId))}</code>`,
      '',
      `Ruxsatlar: <b>${mine.length}</b> / ${PERMS.length}`,
      'Tugmani bossangiz ruxsat yoqiladi yoki o‘chadi:',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        ...kb,
        [{ text: '🗑 Adminni o‘chirish', callback_data: `own:sd:${userId}` }],
        [{ text: '⬅️ Orqaga', callback_data: 'own:st' }],
      ],
    },
  };
}

/** The private message that follows «➕ Admin qo‘shish» carries the new admin. */
export async function handleStaffInput(message) {
  const owner = message.from?.id;
  if (!owner || !isOwner(owner)) return false;
  if (!(await isAddingAdmin(owner))) return false;
  const raw = String(message.text ?? '').trim();
  const forwarded = message.forward_from?.id ?? message.forward_origin?.sender_user?.id;
  let id = /^\d{5,}$/.test(raw) ? raw : '';
  if (id && isOwner(Number(id))) id = '';
  if (!id && forwarded) id = String(forwarded);
  if (!id) {
    await tg
      .sendMessage(owner, '❌ ID topilmadi. Raqam yuboring yoki foydalanuvchi xabarini forward qiling.')
      .catch(() => {});
    return true;
  }
  const name =
    message.forward_from?.first_name ?? message.forward_origin?.sender_user?.first_name ?? '';
  await addStaff(id, { perms: DEFAULT_PERMS, addedBy: String(owner), name });
  await stopAddAdmin(owner);
  await showTo(owner, await staffCard(id));
  return true;
}

/** Private-chat commands for the bot admin. Returns true when it handled the text. */
export async function handleOwnerMessage(message) {
  const text = String(message.text ?? '').trim();
  const m = text.match(/^[/!]([a-zA-Z][a-zA-Z0-9_]*)(?:@\w+)?(?:\s+([\s\S]*))?$/);
  if (!m) return false;
  const cmd = m[1].toLowerCase();
  const args = (m[2] ?? '').trim();
  const here = message.chat.id;
  const from = message.from?.id;

  // The owner and the staff admins share this panel; everyone else gets the guest flow.
  if (!from || !(isOwner(from) || (await isBotStaff(from)))) return false;
  const noPerm = '❌ Sizda bu amal uchun ruxsat yo‘q.';

  if (['start', 'help', 'admin', 'panel', 'menu', 'groups', 'chats', 'guruhlar'].includes(cmd)) {
    await showTo(here, await ownerMenu(0, from));
    return true;
  }
  if (cmd === 'stats' || cmd === 'statistika') {
    if (!(await hasPerm(from, 'stats'))) return tg.sendMessage(here, noPerm).then(() => true);
    await showTo(here, await statsMessage());
    return true;
  }
  if (cmd === 'link' || cmd === 'havola') {
    if (!args) {
      await showTo(here, await ownerMenu(0, from));
      return true;
    }
    const chatId = await resolveChat(args);
    if (!chatId) {
      await tg.sendMessage(here, '❌ Guruhni ko‘rsating: <code>/link -1001234567890</code> yoki <code>/link @guruh</code>');
      return true;
    }
    if (!(await canManageGroup(from, chatId)) || !(await hasPerm(from, 'invites'))) {
      return tg.sendMessage(here, noPerm).then(() => true);
    }
    await showTo(here, await linkMessage(chatId));
    return true;
  }
  if (cmd === 'newlink' || cmd === 'yangilink') {
    if (!args) return tg.sendMessage(here, '❌ <code>/newlink &lt;guruh id yoki @username&gt;</code>').then(() => true);
    const chatId = await resolveChat(args);
    if (!(await canManageGroup(from, chatId)) || !(await hasPerm(from, 'invites'))) {
      return tg.sendMessage(here, noPerm).then(() => true);
    }
    await showTo(here, await linkMessage(chatId, { refresh: true }));
    return true;
  }
  if (cmd === 'revokelink' || cmd === 'revoke' || cmd === 'bekor') {
    if (!args) return tg.sendMessage(here, '❌ <code>/revokelink &lt;guruh id yoki @username&gt;</code>').then(() => true);
    const chatId = await resolveChat(args);
    if (!(await canManageGroup(from, chatId)) || !(await hasPerm(from, 'invites'))) {
      return tg.sendMessage(here, noPerm).then(() => true);
    }
    const res = await revokeAllLinks(chatId);
    await tg.sendMessage(
      here,
      res.ok
        ? `✅ <b>${escapeHtml(await titleOf(chatId))}</b> havolalari bekor qilindi.`
        : `❌ Bekor qilinmadi: <code>${escapeHtml(res.error)}</code>`,
    );
    return true;
  }
  if (['broadcast', 'send', 'xabar', 'xabaryubor'].includes(cmd)) {
    await clearBroadcast(here);
    const panel = await broadcastPanel(here);
    await showTo(here, panel);
    return true;
  }
  if (['btn', 'button', 'tugma', 'buttons', 'tugmalar'].includes(cmd)) {
    const state = await getBroadcast(here);
    if (!state) {
      await tg.sendMessage(here, '❌ Avval <code>/send</code> bilan xabar tayyorlang, keyin tugma qo‘shasiz.');
      return true;
    }
    if (args && (await saveButtonBlock(here, args))) return true;
    await setBroadcast(here, { ...state, stage: 'buttons' });
    await showTo(here, buttonsPanel());
    return true;
  }
  if (['cancel', 'bekor'].includes(cmd)) {
    await clearBroadcast(here);
    await stopAddAdmin(from);
    await showTo(here, await ownerMenu(0, from));
    return true;
  }
  if (['admins', 'team', 'adminlar'].includes(cmd)) {
    if (!isOwner(from)) return tg.sendMessage(here, '❌ Adminlarni boshqarish faqat bosh admin uchun.').then(() => true);
    await stopAddAdmin(from);
    await showTo(here, await staffPanel());
    return true;
  }
  if (cmd === 'addadmin') {
    if (!isOwner(from)) return tg.sendMessage(here, '❌ Faqat bosh admin admin qo‘sha oladi.').then(() => true);
    if (!args) {
      await startAddAdmin(from);
      await tg.sendMessage(here, ADD_ADMIN_TEXT);
      return true;
    }
    const id = args.replace(/[^\d]/g, '');
    if (!id) return tg.sendMessage(here, '❌ <code>/addadmin 123456789</code>').then(() => true);
    await addStaff(id, { perms: DEFAULT_PERMS, addedBy: String(from) });
    await showTo(here, await staffCard(id));
    return true;
  }
  if (cmd === 'deladmin') {
    if (!isOwner(from)) return tg.sendMessage(here, '❌ Faqat bosh admin adminni o‘chiradi.').then(() => true);
    const id = args.replace(/[^\d]/g, '');
    if (!id) return tg.sendMessage(here, '❌ <code>/deladmin 123456789</code>').then(() => true);
    await removeStaff(id);
    await showTo(here, await staffPanel());
    return true;
  }
  if (cmd === 'leave' || cmd === 'chiqish') {
    if (!args) return tg.sendMessage(here, '❌ <code>/leave &lt;guruh id&gt;</code>').then(() => true);
    const chatId = await resolveChat(args);
    if (!(await canManageGroup(from, chatId))) return tg.sendMessage(here, noPerm).then(() => true);
    await showTo(here, await leaveConfirm(chatId));
    return true;
  }
  if (cmd === 'id') {
    await tg.sendMessage(here, `🆔 <code>${message.from.id}</code>`);
    return true;
  }
  return false;
}

/** Callback buttons of the owner panel: own:<action>:<arg> */
export async function handleOwnerCallback(query) {
  const answer = (text = '', alert = false) => tg.answerCallback(query.id, text, alert).catch(() => {});
  const from = query.from?.id;
  if (!from || !(isOwner(from) || (await isBotStaff(from)))) {
    await answer('❌ Bu faqat bot admini uchun.', true);
    return true;
  }
  const parts = String(query.data ?? '').split(':');
  const action = parts[1] ?? '';
  const arg = parts.slice(2).join(':');
  const msg = query.message;
  const show = async (payload) => {
    if (msg?.chat?.id && msg?.message_id) {
      await tg
        .editMessageText(msg.chat.id, msg.message_id, payload.text, { reply_markup: payload.reply_markup })
        .catch(() => {});
    }
    await answer();
  };

  switch (action) {
    case 'noop':
      await answer();
      return true;
    case 'm':
      await show(await ownerMenu(Number(arg) || 0, from));
      return true;
    case 'g':
      await show(await groupCard(arg, from));
      return true;
    case 'st':
      if (!isOwner(from)) {
        await answer('❌ Faqat bosh admin.', true);
        return true;
      }
      await show(await staffPanel());
      return true;
    case 'sx':
      if (!isOwner(from)) {
        await answer('❌ Faqat bosh admin.', true);
        return true;
      }
      await startAddAdmin(from);
      await tg.sendMessage(from, ADD_ADMIN_TEXT).catch(() => {});
      await answer('ID yuboring');
      return true;
    case 'sa':
      if (!isOwner(from)) {
        await answer('❌ Faqat bosh admin.', true);
        return true;
      }
      await show(await staffCard(parts[2]));
      return true;
    case 'sp': {
      if (!isOwner(from)) {
        await answer('❌ Faqat bosh admin.', true);
        return true;
      }
      const id = parts[2];
      const perm = parts[3] ?? '';
      const next = await togglePerm(id, perm);
      if (!next) {
        await answer('Ruxsat topilmadi.', true);
        return true;
      }
      await show(await staffCard(id));
      await answer(next.includes(perm) ? 'Yoqildi' : 'O‘chirildi');
      return true;
    }
    case 'sd': {
      if (!isOwner(from)) {
        await answer('❌ Faqat bosh admin.', true);
        return true;
      }
      await removeStaff(parts[2]);
      await show(await staffPanel());
      await answer('Admin o‘chirildi');
      return true;
    }
    case 'lnk':
      if (!(await canManageGroup(from, arg)) || !(await hasPerm(from, 'invites'))) {
        await answer('❌ Ruxsat yo‘q.', true);
        return true;
      }
      await show(await linkMessage(arg));
      return true;
    case 'new': {
      if (!(await canManageGroup(from, arg)) || !(await hasPerm(from, 'invites'))) {
        await answer('❌ Ruxsat yo‘q.', true);
        return true;
      }
      const payload = await linkMessage(arg, { refresh: true });
      await show(payload);
      return true;
    }
    case 'rev': {
      if (!(await canManageGroup(from, arg)) || !(await hasPerm(from, 'invites'))) {
        await answer('❌ Ruxsat yo‘q.', true);
        return true;
      }
      const res = await revokeAllLinks(arg);
      await show(await linkMessage(arg));
      await answer(res.ok ? 'Havolalar bekor qilindi, yangisi tayyor' : `Xatolik: ${res.error}`, !res.ok);
      return true;
    }
    case 'btns': {
      const state = await getBroadcast(query.from.id);
      if (state) await setBroadcast(query.from.id, { ...state, buttons: [] });
      await show(await broadcastPanel(query.from.id));
      return true;
    }
    case 'bc': {
      const owner = query.from.id;
      const state = await getBroadcast(owner);
      const target = { u: 'users', g: 'groups', a: 'all' }[arg];
      if (target) {
        await setBroadcast(owner, { stage: 'content', target, buttons: [], support: true });
        await show(await broadcastPanel(owner));
        return true;
      }
      if (arg === 'start') {
        await show(await broadcastPanel(owner));
        return true;
      }
      if (arg === 'x') {
        await clearBroadcast(owner);
        await show(await ownerMenu(0));
        return true;
      }
      if (arg === 'btn') {
        if (!state) {
          await answer('Avval /send bilan xabar tayyorlang.', true);
          return true;
        }
        await setBroadcast(owner, { ...state, stage: 'buttons' });
        await show(buttonsPanel());
        return true;
      }
      if (arg === 'sup') {
        if (!state || state.stage !== 'ready') {
          await answer('Avval xabar tayyorlang.', true);
          return true;
        }
        const next = { ...state, support: !state.support };
        await setBroadcast(owner, next);
        await show(await broadcastPanel(owner));
        return true;
      }
      if (arg === 're') {
        if (!state) return true;
        await setBroadcast(owner, { ...state, stage: 'content' });
        await show(await broadcastPanel(owner));
        return true;
      }
      if (arg === 'go') {
        if (!state || state.stage !== 'ready') {
          await answer('Avval xabar tayyorlang.', true);
          return true;
        }
        await answer('Yuborilmoqda…');
        const res = await deliver(state);
        await clearBroadcast(owner);
        await show({
          text: `📢 <b>Yuborildi:</b> ${res.sent} / ${res.total}\n❌ Xatolik: <b>${res.failed}</b>`,
          reply_markup: {
            inline_keyboard: [
              [{ text: '📨 Yana yuborish', callback_data: 'own:bc:start' }],
              [{ text: '⬅️ Orqaga', callback_data: 'own:m:0' }],
            ],
          },
        });
        return true;
      }
      await answer();
      return true;
    }
    case 'stats':
      if (!(await hasPerm(from, 'stats'))) {
        await answer('❌ Ruxsat yo‘q.', true);
        return true;
      }
      await show(await statsMessage());
      return true;
    case 'leave':
      if (!(await canManageGroup(from, arg))) {
        await answer('❌ Ruxsat yo‘q.', true);
        return true;
      }
      await show(await leaveConfirm(arg));
      return true;
    case 'leave2': {
      if (!(await canManageGroup(from, arg))) {
        await answer('❌ Ruxsat yo‘q.', true);
        return true;
      }
      await tg.leaveChat(arg).catch(() => {});
      await forgetChat(arg).catch(() => {});
      await show({
        text: `🚪 Bot <code>${escapeHtml(arg)}</code> guruhidan chiqdi.`,
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Orqaga', callback_data: 'own:m:0' }]] },
      });
      return true;
    }
    default:
      await answer();
      return true;
  }
}
