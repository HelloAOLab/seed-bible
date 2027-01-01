import "./FiveVerses.css";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { useI18n } from "../../i18n";
import {
  formatGameDate,
  gameDateToday,
  isPracticeGame,
  resolveGameDate,
} from "../../managers/fiveVerses/game";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  closeContextMenus,
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { CloseButton } from "../CloseButton/CloseButton";
import { MaterialIcon } from "../icons";
import { TooltipTrigger } from "../TooltipTrigger/TooltipTrigger";
import { Button } from "../Button/Button";
import { FiveVersesIcon } from "./FiveVersesIcon";

/**
 * The game's tab, and whether the game is on screen. Neither until the page
 * has hydrated, since the server doesn't know a game is open.
 */
export function useFiveVersesTab(state: SeedBibleState) {
  const isMounted = useSignal(false);
  useEffect(() => {
    isMounted.value = true;
  }, []);
  const tab = isMounted.value ? state.fiveVersesTab.tab.value : null;
  return { tab, isSelected: !!tab && state.fiveVersesTab.isOpen.value };
}

/** The game among the reader's tabs, from when it's opened until it's closed. */
export function FiveVersesTab(props: {
  state: SeedBibleState;
  collapsed: boolean;
  closeLayoutMenu: () => void;
}) {
  const { state, collapsed, closeLayoutMenu } = props;
  const { t, language } = useI18n();
  const { tab, isSelected } = useFiveVersesTab(state);
  if (!tab) return null;

  const title = t("five-verses", {
    defaultValue: "Chapter and Verse Guessing Game",
  });
  const select = () => {
    closeContextMenus();
    closeLayoutMenu();
    state.fiveVersesTab.open();
  };
  if (collapsed) {
    return (
      <TooltipTrigger label={title}>
        <button
          type="button"
          className={`sb-collapsed-tab-tile${
            isSelected ? " sb-collapsed-tab-tile-selected" : ""
          }`}
          aria-label={title}
          onClick={select}
        >
          <FiveVersesIcon />
        </button>
      </TooltipTrigger>
    );
  }
  return (
    <div className={`sb-tab-row${isSelected ? " sb-tab-row-selected" : ""}`}>
      <button type="button" className="sb-tab-button" onClick={select}>
        <div className="sb-tab-main-content" title={title}>
          <span className="sb-five-verses-tab-icon">
            <FiveVersesIcon size={18} />
          </span>
          <span className="sb-tab-main-title">
            {t("five-verses-tab", { defaultValue: "Chapter and Verse" })}
          </span>
          <span className="sb-tab-main-sep" aria-hidden="true">
            •
          </span>
          <span className="sb-tab-main-translation">
            {isPracticeGame(tab.date)
              ? t("five-verses-practice", { defaultValue: "Practice" })
              : formatGameDate(
                  resolveGameDate(tab.date, gameDateToday()),
                  language,
                  "short"
                )}
          </span>
        </div>
      </button>
      <ContextMenuWithButton
        onClick={closeLayoutMenu}
        anchorClassName="sb-tab-menu-anchor"
        buttonClassName="sb-tab-menu-button"
        menuClassName="sb-tab-menu"
        label={t("open-tab-menu", { defaultValue: "Open tab menu" })}
      >
        <ContextMenuItem
          className="sb-tab-menu-item"
          onClick={state.fiveVersesTab.close}
        >
          <MaterialIcon
            className="sb-context-menu-item-icon"
            aria-hidden="true"
          >
            close
          </MaterialIcon>
          <span>{t("close", { defaultValue: "Close" })}</span>
        </ContextMenuItem>
      </ContextMenuWithButton>
    </div>
  );
}

/**
 * The way back to the game after leaving it for a passage, on a phone, where
 * the tabs are out of sight.
 */
export function FiveVersesReturn(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const { tab, isSelected } = useFiveVersesTab(state);
  const isHidden = useSignal(false);
  useEffect(() => {
    if (isSelected) isHidden.value = false;
  }, [isSelected]);
  if (!tab || isSelected || isHidden.value) return null;
  return (
    <div className="sb-five-verses-return">
      <Button
        variant="primary"
        shape="pill"
        icon={<FiveVersesIcon size={18} />}
        onClick={state.fiveVersesTab.open}
      >
        {t("five-verses-return", { defaultValue: "Back to the game" })}
      </Button>
      <CloseButton
        label={t("dismiss", { defaultValue: "Dismiss" })}
        onClose={() => (isHidden.value = true)}
      />
    </div>
  );
}
