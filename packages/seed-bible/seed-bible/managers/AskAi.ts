import type { ChatsManager } from "./ChatsManager";

/**
 * Most recent local (non-shared) chat that has this AI provider as its one
 * agent. Returns null when none exists so the caller can create one.
 *
 * A session's group chat is never used, even while nobody else is active in
 * it: the others would read the question when they come back. Nor is a chat
 * with other agents in it, since a message goes to whichever spoke last.
 */
function findLocalChatForProvider(chats: ChatsManager, providerId: string) {
  const sessions = chats.chats?.value ?? [];
  for (let i = sessions.length - 1; i >= 0; i--) {
    const chat = sessions[i];
    if (!chat || "isShared" in chat) {
      continue;
    }
    const agents = (chat.participants?.value ?? []).filter(
      (participant) => participant.isAI
    );
    if (agents.length === 1 && agents[0]?.providerId === providerId) {
      return chat;
    }
  }
  return null;
}

/**
 * Opens (or reuses) a local chat with `providerId` and puts `text` in its
 * compose field for the person to add to, or with `send`, sends it. Reuses an
 * existing thread with that agent when possible so follow-up questions keep
 * conversation context. No-ops when the provider is gone or a chat cannot be
 * created. Returns whether a chat took the text.
 */
export function askAi(options: {
  chats: ChatsManager;
  openChat?: () => void;
  providerId: string;
  text: string;
  send?: boolean;
}): boolean {
  const { chats, openChat, providerId, text, send = false } = options;
  if (!chats.providers.value.some((entry) => entry.id === providerId)) {
    return false;
  }

  const chat =
    findLocalChatForProvider(chats, providerId) ?? chats.createLocalSession?.();
  if (!chat) {
    return false;
  }
  chat.addParticipant(providerId);
  // Selected before the text is handed over, so a chat that's already on
  // screen doesn't take text meant for this one.
  chats.selectChat(chat.id);
  if (send) {
    chats.outgoingMessage.value = { chatId: chat.id, text };
  } else if (chats.composerDraft) {
    chats.composerDraft.value = text;
  }
  openChat?.();
  return true;
}
