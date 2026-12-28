import { useI18n } from "../../i18n/I18nManager";
import { translateTitle } from "../../app/utils";
import { askAi } from "../../managers/AskAi";
import type { ChatsManager } from "../../managers/ChatsManager";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { IconButton } from "../IconButton/IconButton";

/**
 * Asks an AI agent what's typed in Discover's search box, opening its chat for
 * the answer. With several agents installed it lists them to pick from; with
 * none it renders nothing.
 */
export function AskAiSearchButton(props: {
  chats: ChatsManager;
  openChatPanel: () => void;
  query: string;
  /** Runs once the question is in the agent's chat, to empty the search box. */
  onAsked: () => void;
}) {
  const { chats, openChatPanel, query, onAsked } = props;
  const { t } = useI18n();
  const providers = chats.providers.value;
  const [firstProvider] = providers;
  if (!firstProvider) {
    return null;
  }

  const label = t("ask-ai", { defaultValue: "Ask AI" });
  const ask = (providerId: string) => {
    const asked = askAi({
      chats,
      openChat: openChatPanel,
      providerId,
      text: query.trim(),
      send: true,
    });
    if (asked) onAsked();
  };

  if (providers.length === 1) {
    return (
      <IconButton
        icon="auto_awesome"
        size="sm"
        label={label}
        onClick={() => ask(firstProvider.id)}
      />
    );
  }

  return (
    <ContextMenuWithButton icon="auto_awesome" size="sm" label={label}>
      {providers.map((provider) => (
        <ContextMenuItem key={provider.id} onClick={() => ask(provider.id)}>
          {translateTitle(t, provider.name)}
        </ContextMenuItem>
      ))}
    </ContextMenuWithButton>
  );
}
