/**
 * Buttons for a broadcast message.
 *
 *   ✨ Reklama — @reklamag — yashil
 *   Kanal — @postbotfeed | Yordam — t.me/postbot?start=help
 *   Adminga yozish
 *
 * One line = one row. «|» splits a row into buttons. Each button is
 * «Matn — havola», and a color may come last. A button with no link and an
 * “Adminga yozish” text calls the support flow.
 */

const COLORS = {
  yashil: 'success',
  green: 'success',
  'ko‘k': 'primary',
  "ko'k": 'primary',
  kok: 'primary',
  blue: 'primary',
  qizil: 'danger',
  red: 'danger',
};

const SUPPORT_WORDS = ['adminga yozish', 'adminga', 'admin'];

/** Lower case, straight quotes, single spaces. */
const plain = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[’‘`´ʻ]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

const isLink = (s) => /^(https?:\/\/|tg:\/\/|t\.me\/|@)/i.test(s) || /^\S+\.\S+$/.test(s);

function toUrl(value) {
  const u = String(value).trim();
  if (/^(https?|tg):\/\//i.test(u)) return u;
  if (u.startsWith('@')) return `https://t.me/${u.slice(1)}`;
  return `https://${u.replace(/^t\.me\//i, 't.me/')}`;
}

/** «Matn — havola — rang» → { button } or { error }. */
function toButton(part) {
  const [label, ...rest] = String(part)
    .split(/\s*[—–]\s*|\s+-\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!label) return { error: 'Bo‘sh qator.' };

  let url = '';
  let style = '';
  for (const piece of rest) {
    if (!style && COLORS[plain(piece)]) style = COLORS[plain(piece)];
    else if (!url && isLink(piece)) url = toUrl(piece);
    else return { error: `«${piece}» tushunarsiz — havola yoki rang kerak.` };
  }

  const button = { text: label };
  if (url) button.url = url;
  else if (SUPPORT_WORDS.includes(plain(label))) button.callback_data = 'sup:w';
  else return { error: `«${label}» ga havola yo‘q.` };
  if (style) button.style = style;
  return { button };
}

/** Admin text block → { rows: [[button, …], …], errors: [text] }. */
export function parseButtons(text) {
  const rows = [];
  const errors = [];
  for (const line of String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)) {
    const items = line.split('|').map(toButton);
    if (items.every((item) => item.button)) rows.push(items.map((item) => item.button));
    else errors.push(...items.filter((item) => item.error).map((item) => item.error));
  }
  return { rows, errors };
}

export const buttonsGuide =
  '🧩 <b>Tugmalar qo‘shish</b>\n\n' +
  '• Yangi qator = yangi tugma\n' +
  '• Bir qatorda bir nechta — <code>|</code> bilan ajrat\n' +
  '• Oxirida rang: yashil, ko‘k yoki qizil\n\n' +
  '<b>Xabar namunasi:</b>\n' +
  '<pre>✨ Reklama — @reklamag — yashil\n' +
  'Kanal — @postbotfeed | Yordam — t.me/postbot?start=help</pre>\n\n' +
  '👇 <b>Tugmalarni yuboring.</b>\n\n' +
  '💡 «✍️ Adminga yozish» tugmasi uchun shunchaki <code>Adminga yozish</code> deb yozing.\n\n' +
  '<i>Bu yo‘riqnoma faqat sizga ko‘rinadi — foydalanuvchilarga ketmaydi.</i>';
