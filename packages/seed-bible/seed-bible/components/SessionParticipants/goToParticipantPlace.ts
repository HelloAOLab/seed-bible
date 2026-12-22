import type {
  BibleReadingSession,
  ConnectedSessionUser,
} from "../../managers/SessionsManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type { I18nHook } from "../../i18n/I18nManager";
import { getUserDisplayName } from "../Avatar/Avatar";

/**
 * Opens the session's tab and takes this reader to where `user` is reading,
 * saying so when that can't be done.
 */
export async function goToParticipantPlace(
  state: SeedBibleState,
  session: BibleReadingSession,
  user: ConnectedSessionUser,
  t: I18nHook["t"]
): Promise<void> {
  const tab = state.tabs.tabs
    .peek()
    .find((item) => item.sharedSession === session);
  if (tab) {
    state.app.selectTab(tab.id);
  }

  const result = await session.goToParticipant(user.connectionId);
  const name = getUserDisplayName(user, t);
  if (result === "unavailable") {
    state.app.toast(
      t("session-participant-place-unavailable", {
        defaultValue:
          "The chapter {{name}} is reading isn't in your translation.",
        name,
      })
    );
  } else if (result === "failed") {
    state.app.toast(
      t("session-participant-place-failed", {
        defaultValue: "Couldn't open the chapter {{name}} is reading.",
        name,
      })
    );
  }
}
