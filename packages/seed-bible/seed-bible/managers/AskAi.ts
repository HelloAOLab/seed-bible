import type { ChatsManager } from "./ChatsManager";

/**
 * Most recent local (non-shared) chat that already includes this AI provider.
 * Shared/remote chats are skipped so asking an agent stays a personal
 * conversation. Returns null when none exists so the caller can create one.
 */
function findLocalChatForProvider(chats: ChatsManager, providerId: string) {
  const sessions = chats.chats?.value ?? [];
  for (let i = sessions.length - 1; i >= 0; i--) {
    const chat = sessions[i];
    if (!chat) {
      continue;
    }
    const participants = chat.participants?.value;
    if (
      !participants ||
      participants.some((participant) => participant.isRemote)
    ) {
      continue;
    }
    if (
      participants.some(
        (participant) =>
          participant.isAI && participant.providerId === providerId
      )
    ) {
      return chat;
    }
  }
  return null;
}

/**
 * Opens (or reuses) a local chat with `providerId` and puts `text` in its
 * compose field, unsent, for the person to add to or send. Reuses an existing
 * thread with that agent when possible so follow-up questions keep
 * conversation context. No-ops when the provider is gone or a chat cannot be
 * created.
 */
export function askAi(options: {
  chats: ChatsManager;
  openChat?: () => void;
  providerId: string;
  text: string;
}) {
  const { chats, openChat, providerId, text } = options;
  if (!chats.providers.value.some((entry) => entry.id === providerId)) {
    return;
  }

  if (chats.composerDraft) {
    chats.composerDraft.value = text;
  }

  const chat =
    findLocalChatForProvider(chats, providerId) ?? chats.createLocalSession?.();
  if (!chat) {
    return;
  }
  chat.addParticipant(providerId);
  chats.selectChat(chat.id);
  openChat?.();
}
