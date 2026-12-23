import type { ChatsManager } from "./ChatsManager";

/**
 * Most recent local (non-shared) chat that already includes this AI provider,
 * or with `onlyAgent`, has it as its one agent. Shared/remote chats are
 * skipped so asking an agent stays a personal conversation. Returns null when
 * none exists so the caller can create one.
 */
function findLocalChatForProvider(
  chats: ChatsManager,
  providerId: string,
  onlyAgent: boolean
) {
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
      onlyAgent &&
      participants.some(
        (participant) =>
          participant.isAI && participant.providerId !== providerId
      )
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

  if (!send && chats.composerDraft) {
    chats.composerDraft.value = text;
  }

  // A chat sends a message to whichever of its agents spoke last, so one with
  // other agents in it could send this to the wrong one.
  const chat =
    findLocalChatForProvider(chats, providerId, send) ??
    chats.createLocalSession?.();
  if (!chat) {
    return false;
  }
  chat.addParticipant(providerId);
  if (send) {
    chats.outgoingMessage.value = { chatId: chat.id, text };
  }
  chats.selectChat(chat.id);
  openChat?.();
  return true;
}
