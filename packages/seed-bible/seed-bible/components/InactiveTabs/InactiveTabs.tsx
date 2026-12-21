import { Button } from "../Button/Button";
import { CloseButton } from "../CloseButton/CloseButton";
import { SettingRow } from "../SettingRow/SettingRow";
import { Switch } from "../Switch/Switch";
import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import "./InactiveTabs.css";

/**
 * Tells the user, above their tabs, that this load moved some unused tabs
 * into the Inactive tabs folder. Hidden once dismissed or the folder opens.
 */
export function InactiveTabsNotice(props: { state: SeedBibleState }) {
  const { inactiveTabs } = props.state;
  const { t } = useI18n();
  const count = inactiveTabs.movedCount.value;
  if (count === 0) return null;

  return (
    <div className="sb-inactive-tabs-notice" role="status">
      <p className="sb-inactive-tabs-notice-text">
        {t("inactive-tabs-moved", {
          count,
          defaultValue:
            "{{count}} tabs you hadn't used in 20 days were moved to Inactive tabs.",
        })}
      </p>
      <div className="sb-inactive-tabs-notice-actions">
        <Button size="sm" variant="secondary" onClick={inactiveTabs.openFolder}>
          {t("inactive-tabs-show", { defaultValue: "Show" })}
        </Button>
        <CloseButton
          className="sb-inactive-tabs-notice-close"
          onClose={inactiveTabs.dismissNotice}
        />
      </div>
    </div>
  );
}

/**
 * Shown at the top of the Inactive tabs folder until the user has read it:
 * what the folder is, how to get a tab back, and a switch to stop the sweep.
 */
export function InactiveTabsExplainer(props: { state: SeedBibleState }) {
  const { inactiveTabs, settings } = props.state;
  const { t } = useI18n();
  if (inactiveTabs.explained.value) return null;

  return (
    <div className="sb-inactive-tabs-explainer">
      <p className="sb-inactive-tabs-explainer-text">
        {t("inactive-tabs-explainer", {
          defaultValue:
            "Tabs you haven't used in 20 days are moved here, so your open tabs don't pile up. Nothing is deleted.",
        })}
      </p>
      <p className="sb-inactive-tabs-explainer-text">
        {t("inactive-tabs-restore", {
          defaultValue:
            "To get a tab back, open it from this folder. It stays here until you remove it.",
        })}
      </p>
      <SettingRow
        className="sb-inactive-tabs-explainer-setting"
        label={t("move-inactive-tabs", {
          defaultValue: "Move inactive tabs here",
        })}
      >
        <Switch
          checked={settings.settings.value.moveInactiveTabs}
          onToggled={(checked) => {
            settings.setMoveInactiveTabs(checked);
          }}
        />
      </SettingRow>
      <Button
        size="sm"
        variant="secondary"
        className="sb-inactive-tabs-explainer-done"
        onClick={inactiveTabs.markExplained}
      >
        {t("onboarding.gotIt", { defaultValue: "Got it" })}
      </Button>
    </div>
  );
}
