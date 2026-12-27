import { tg } from '../telegram/api.js';

/**
 * Works for public AND private (invite-only) groups, as long as the bot is a
 * member with the "invite users" right. Order of attempts:
 *  1. the chat's primary link (exportChatInviteLink),
 *  2. a brand-new link (createChatInviteLink), first without approval,
 *  3. a join-request link when the group only accepts approved members,
 *  4. the public @username link, if the group has one.
 */
export async function getInviteLink(chatId) {
  let lastError = null;

  try {
    const link = await tg.exportChatInviteLink(chatId);
    if (typeof link === 'string' && link) return { ok: true, link, kind: 'primary' };
  } catch (err) {
    lastError = err;
  }

  for (const createsJoinRequest of [false, true]) {
    try {
      const res = await tg.createChatInviteLink(chatId, {
        name: `MC Guard ${new Date().toISOString().slice(0, 10)}`,
        creates_join_request: createsJoinRequest,
      });
      if (res?.invite_link) {
        return { ok: true, link: res.invite_link, kind: createsJoinRequest ? 'request' : 'new' };
      }
    } catch (err) {
      lastError = err;
    }
  }

  try {
    const chat = await tg.getChat(chatId);
    if (chat?.username) {
      return { ok: true, link: `https://t.me/${chat.username}`, kind: 'username' };
    }
  } catch (err) {
    lastError = lastError ?? err;
  }

  return { ok: false, error: lastError?.description || lastError?.message || 'unknown error' };
}

/** Revokes the current primary link so the old one stops working. */
export async function revokeAllLinks(chatId) {
  let current = null;
  try {
    current = await tg.exportChatInviteLink(chatId);
  } catch (err) {
    return { ok: false, error: err?.description || err?.message || 'no link' };
  }
  if (typeof current !== 'string' || !current) return { ok: false, error: 'no link' };
  try {
    await tg.revokeChatInviteLink(chatId, current);
    return { ok: true, revoked: current };
  } catch (err) {
    return { ok: false, error: err?.description || err?.message || 'unknown error' };
  }
}

/** Revoke, then hand out a fresh link. */
export async function resetInviteLink(chatId) {
  await revokeAllLinks(chatId);
  return getInviteLink(chatId);
}
