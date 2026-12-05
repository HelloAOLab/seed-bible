import { useI18n } from "../../i18n/I18nManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { Button } from "../Button/Button";
import {
  ContextMenuItem,
  ContextMenuWithButton,
} from "../ContextMenu/ContextMenu";
import { MaterialIcon } from "../icons";
import {
  availableCreateOptions,
  type CreateMenuPlacement,
} from "./createOptions";
import "./CreateMenu.css";

export interface CreateMenuProps extends CreateMenuPlacement {
  state: SeedBibleState;
  /** Extra classes for the button, for placement. */
  className?: string;
}

/**
 * The "+ Create" button for starting any new piece of content, and its menu
 * of `CREATE_OPTIONS`. A screen about one kind of item has a "+ New …" button
 * instead, which makes that item straight away.
 */
export function CreateMenu(props: CreateMenuProps) {
  const { state, className, ...placement } = props;
  const { t } = useI18n();
  const options = availableCreateOptions(!!state.login.userId.value);

  return (
    <ContextMenuWithButton
      buttonClassName={className}
      trigger={(menu) => (
        <Button {...menu} variant="primary" size="sm" shape="pill" icon="add">
          {/* The arrow tells it apart from a "+ New …" button, which makes
              one thing straight away rather than opening a menu. */}
          <span className="sb-create-menu-label">
            {t("create-menu", { defaultValue: "Create" })}
            <MaterialIcon className="sb-create-menu-arrow" aria-hidden="true">
              expand_more
            </MaterialIcon>
          </span>
        </Button>
      )}
    >
      {options.map((option) => (
        <ContextMenuItem
          key={option.id}
          onClick={() => void option.start(state, placement)}
        >
          <MaterialIcon className="sb-context-menu-item-icon">
            {option.icon}
          </MaterialIcon>
          {option.label(t)}
        </ContextMenuItem>
      ))}
    </ContextMenuWithButton>
  );
}
