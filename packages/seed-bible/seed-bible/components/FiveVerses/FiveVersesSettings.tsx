import "./FiveVerses.css";
import { useSignal } from "@preact/signals";
import { useEffect, useMemo } from "preact/hooks";
import { useI18n } from "../../i18n";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { Dialog } from "../Dialog/Dialog";
import { IconButton } from "../IconButton/IconButton";
import { SearchableSelect } from "../SearchableSelect/SearchableSelect";
import { SettingRow } from "../SettingRow/SettingRow";
import { Switch } from "../Switch/Switch";
import { BookOrderPicker } from "./ChoicePicker";

/** Offered first, ahead of every other translation in the API. */
const FEATURED_TRANSLATIONS = ["AAB", "BSB"];

/** The translation the game is played in: the one picked for it, or else the reader's. */
export function gameTranslationId({
  fiveVerses,
  today,
}: Pick<SeedBibleState, "fiveVerses" | "today">): string {
  return (
    fiveVerses.translationId.value ??
    today.lastTranslationId.value ??
    today.getDefaultTranslation() ??
    FEATURED_TRANSLATIONS[0]!
  );
}

/** The gear in the game's title bar, and the settings it opens. */
export function FiveVersesSettingsButton(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const open = useSignal(false);
  const label = t("five-verses-settings", { defaultValue: "Game settings" });
  return (
    <>
      <IconButton
        icon="settings"
        label={label}
        aria-haspopup="dialog"
        aria-expanded={open.value}
        onClick={() => (open.value = true)}
      />
      {open.value && (
        <Dialog
          className="sb-five-verses-settings"
          title={label}
          onClose={() => (open.value = false)}
        >
          <TranslationPicker state={state} />
          <div className="sb-five-verses-settings-order">
            <span className="sb-five-verses-settings-label">
              {t("book-order", { defaultValue: "Book order" })}
            </span>
            <BookOrderPicker settings={state.settings} />
            <p>
              {t("five-verses-order-description", {
                defaultValue: "Scores are the same in either order.",
              })}
            </p>
          </div>
          {state.login.userId.value && <SharingSetting state={state} />}
        </Dialog>
      )}
    </>
  );
}

function TranslationPicker(props: { state: SeedBibleState }) {
  const { bibleData, fiveVerses } = props.state;
  const { t } = useI18n();
  const value = gameTranslationId(props.state);
  const catalog = bibleData.availableTranslations.value;
  useEffect(() => {
    // Without the full list the picker still offers the featured ones.
    bibleData.getTranslations().catch((error: unknown) => {
      console.warn("[FiveVerses] Could not load the translations.", error);
    });
  }, []);
  const options = useMemo(() => {
    const byId = new Map(catalog.map((entry) => [entry.id, entry]));
    const ids = new Set([
      ...FEATURED_TRANSLATIONS,
      value,
      ...catalog.map((entry) => entry.id),
    ]);
    return [...ids].map((id) => {
      const entry = byId.get(id);
      return {
        id,
        label: entry ? `${entry.shortName || id} · ${entry.name}` : id,
      };
    });
  }, [catalog, value]);
  return (
    <SearchableSelect
      label={t("translation", { defaultValue: "Translation" })}
      value={value}
      options={options}
      onChange={fiveVerses.setTranslation}
      searchPlaceholder={t("five-verses-search-translations", {
        defaultValue: "Search translations",
      })}
      emptyLabel={t("five-verses-no-translations", {
        defaultValue: "No translations found",
      })}
    />
  );
}

/** Whether friends see the player's scores. Only for someone signed in. */
export function SharingSetting(props: { state: SeedBibleState }) {
  const { app, fiveVerses } = props.state;
  const { t } = useI18n();
  const change = async (sharing: boolean) => {
    if (!(await fiveVerses.setSharing(sharing))) {
      app.toast(
        t("five-verses-sharing-failed", {
          defaultValue: "Couldn't change who sees your results",
        })
      );
    }
  };
  return (
    <SettingRow
      label={t("five-verses-sharing", { defaultValue: "Share my results" })}
      description={t("five-verses-sharing-description", {
        defaultValue:
          "Friends see your scores here and on their Today page. Never which verses they were.",
      })}
    >
      <Switch
        checked={fiveVerses.sharing.value}
        onToggled={(sharing) => void change(sharing)}
      />
    </SettingRow>
  );
}
