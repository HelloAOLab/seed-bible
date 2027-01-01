import "./TodayLayoutEditor.css";
import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { v4 as uuid } from "uuid";
import { useI18n, type I18nHook } from "../../i18n/I18nManager";
import { parseWebsiteUrl } from "../../managers/customizationModel";
import type { SeedBibleCustomization } from "../../managers/customizationModel";
import {
  getReadingPlanLocator,
  type ReadingPlanMetadata,
} from "../../managers/ReadingPlansManager";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  CHURCH_GROUP_ID,
  CHURCH_TODAY_SECTION_TYPES,
  TODAY_LAYOUT_LIMITS,
  findChurchTodayGroup,
  findTodaySection,
  findTodaySlot,
  flattenTodayLayout,
  insertChurchTodaySection,
  isChurchTodayGroup,
  isChurchTodaySection,
  moveTodayGroup,
  moveTodayGroupTo,
  moveTodaySection,
  moveTodaySectionTo,
  removeChurchTodaySection,
  resolveTodayLayout,
  setTodaySectionHidden,
  todaySectionId,
  updateChurchTodayGroup,
  updateChurchTodaySection,
  type ChurchTodayGroup,
  type ChurchTodaySection,
  type ChurchTodaySectionChanges,
  type ChurchTodaySectionType,
  type PersonalTodaySection,
  type PersonalTodaySectionType,
  type TodayLayout,
} from "../../managers/todayLayout";
import { BottomSheet } from "../BottomSheet/BottomSheet";
import { Button } from "../Button/Button";
import { FilterPills } from "../FilterPills/FilterPills";
import { IconButton } from "../IconButton/IconButton";
import { MaterialIcon } from "../icons";
import { SelectField } from "../Select/Select";
import { SettingRow } from "../SettingRow/SettingRow";
import { Switch } from "../Switch/Switch";
import { TextField } from "../TextField/TextField";
import {
  ChurchSection,
  useChurchGroupHeading,
  type ChurchSectionContext,
} from "../TodayPane/ChurchSections";
import {
  PersonalTodaySectionView,
  TodayLayoutSections,
  churchSectionContext,
} from "../TodayPane/TodayPane";
import type { TodayScreenProps } from "../TodayPane/TodayPane";
import { TimeProvider } from "../TodayPane/TimeContext";
import {
  DRAG_ID_ATTRIBUTE,
  GROUP_END_DRAG_ID,
  GROUP_START_DRAG_ID,
  useTodaySectionDrag,
  type TodaySectionDrag,
} from "./useTodaySectionDrag";

type Translate = I18nHook["t"];

export function personalSectionName(
  t: Translate,
  type: PersonalTodaySectionType
): string {
  switch (type) {
    case "resume":
      return t("today-section-resume", { defaultValue: "Keep reading" });
    case "verseOfTheDay":
      return t("today-section-verse-of-the-day", {
        defaultValue: "Verse of the day",
      });
    case "bookmarks":
      return t("today-section-bookmarks", { defaultValue: "Bookmarks" });
    case "search":
      return t("today-section-search", { defaultValue: "Search" });
    case "friends":
      return t("today-section-friends", { defaultValue: "Friends" });
  }
}

export function churchSectionName(
  t: Translate,
  type: ChurchTodaySectionType
): string {
  switch (type) {
    case "announcement":
      return t("today-announcement", { defaultValue: "Announcement" });
    case "recentContent":
      return t("today-section-recent-content", {
        defaultValue: "Recent content",
      });
    case "featuredContent":
      return t("today-section-featured-content", {
        defaultValue: "Featured content",
      });
    case "readingPlan":
      return t("today-section-reading-plan", {
        defaultValue: "Featured reading plan",
      });
  }
}

function churchSectionDescription(
  t: Translate,
  type: ChurchTodaySectionType
): string {
  switch (type) {
    case "announcement":
      return t("today-section-announcement-description", {
        defaultValue:
          "A short message with an optional button, shown between two dates.",
      });
    case "recentContent":
      return t("today-section-recent-content-description", {
        defaultValue:
          "The newest sermons, videos or articles from your content library.",
      });
    case "featuredContent":
      return t("today-section-featured-content-description", {
        defaultValue:
          "Links, videos, playlists and reading plans you feature on the Today screen from your content library.",
      });
    case "readingPlan":
      return t("today-section-reading-plan-description", {
        defaultValue:
          "A reading plan you invite everyone to, with each person's progress.",
      });
  }
}

const CHURCH_SECTION_ICONS: Record<ChurchTodaySectionType, string> = {
  announcement: "campaign",
  recentContent: "video_library",
  featuredContent: "star",
  readingPlan: "event_note",
};

function newChurchSection(type: ChurchTodaySectionType): ChurchTodaySection {
  const id = `section_${uuid()}`;
  switch (type) {
    case "announcement":
      return { id, type, title: "" };
    case "recentContent":
      return { id, type, count: TODAY_LAYOUT_LIMITS.defaultItems };
    case "featuredContent":
    case "readingPlan":
      return { id, type };
  }
}

/**
 * The Today screen editor, laid out like the playlist editor: the real Today
 * screen, where a click anywhere on a section picks it; a bar along the
 * bottom that says what's picked and moves, hides, removes or edits it; and
 * sheets for adding a section (from a "+" between two) and for a section's
 * settings.
 */
export function TodayLayoutEditor(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const mode = useSignal<"edit" | "preview">("edit");
  const selected = useSignal<string | null>(null);
  const addOpen = useSignal(false);
  const settingsOpen = useSignal(false);
  const canvasRef = useRef<HTMLDivElement>(null);

  const record = state.customizations.editingCustomization.value;
  const layout = resolveTodayLayout(record?.todayLayout);
  const save = (next: TodayLayout) =>
    state.customizations.updateEditingTodayLayout(next);
  const { drag, floatingRef, onPointerDown } = useTodaySectionDrag({
    layout,
    canvasRef,
    onDrop: (id, index) => {
      if (id === CHURCH_GROUP_ID) {
        if (layout.findIndex(isChurchTodayGroup) !== index) {
          save(moveTodayGroupTo(layout, index));
        }
      } else if (findTodaySlot(layout, id) !== index) {
        save(moveTodaySectionTo(layout, id, index));
      }
      selected.value = id;
    },
  });
  if (!record) {
    return null;
  }
  const screen = state.getTodayScreenProps();
  const isFull =
    flattenTodayLayout(layout).filter((slot) => slot.kind === "church")
      .length >= TODAY_LAYOUT_LIMITS.churchSections;

  const select = (id: string | null) => {
    selected.value = id;
    if (id === null) {
      settingsOpen.value = false;
    }
  };
  const add = (type: ChurchTodaySectionType) => {
    const section = newChurchSection(type);
    // New sections go at the end of the church group; the bar moves them.
    save(insertChurchTodaySection(layout, section));
    addOpen.value = false;
    select(section.id);
    // A new section is empty until it's set up, so its settings open at once,
    // as a new playlist step opens in the editor.
    settingsOpen.value = true;
  };

  const actions: EditorActions = {
    selected: selected.value,
    select,
    openAdd: () => {
      addOpen.value = true;
    },
    isFull,
    setHidden: (id, hidden) => save(setTodaySectionHidden(layout, id, hidden)),
    dragging: drag,
    startDrag: onPointerDown,
  };
  // While a section is held, the screen shows where it would land.
  const shownLayout = !drag
    ? layout
    : drag.id === CHURCH_GROUP_ID
      ? moveTodayGroupTo(layout, drag.target)
      : moveTodaySectionTo(layout, drag.id, drag.target);
  const heldGroup =
    drag?.id === CHURCH_GROUP_ID ? findChurchTodayGroup(layout) : null;
  const held = drag && !heldGroup ? findTodaySection(layout, drag.id) : null;
  // A section removed or replaced by an undo is no longer there to show.
  const picked =
    selected.value === CHURCH_GROUP_ID
      ? findChurchTodayGroup(layout)
      : selected.value
        ? findTodaySection(layout, selected.value)
        : null;

  return (
    <div className="sb-settings-page sb-cz-page sb-today-editor">
      <div className="sb-today-editor-toolbar">
        <p className="sb-today-editor-intro">
          {t("today-editor-intro", {
            defaultValue:
              "Pick a section on the Today screen to change it, or drag it somewhere else. People who open your link see this layout.",
          })}
        </p>
        <FilterPills
          aria-label={t("today-editor-mode", { defaultValue: "Editor mode" })}
          options={[
            {
              value: "edit",
              label: t("today-editor-mode-edit", { defaultValue: "Edit" }),
            },
            {
              value: "preview",
              label: t("today-editor-mode-preview", {
                defaultValue: "Preview",
              }),
            },
          ]}
          value={mode.value}
          onChange={(value) => {
            mode.value = value;
          }}
        />
      </div>
      <TimeProvider>
        <div
          ref={canvasRef}
          className="sb-today-editor-canvas sb-today-pane"
          data-sb-today-layout={screen.isMobile.value ? "mobile" : "desktop"}
          aria-label={t("today-editor-canvas", {
            defaultValue: "Today screen",
          })}
          role="region"
        >
          <div className="sb-today-container">
            <div className="sb-today-content">
              {mode.value === "preview" ? (
                <TodayLayoutSections props={screen} />
              ) : (
                <EditableLayout
                  layout={shownLayout}
                  screen={screen}
                  customization={record}
                  actions={actions}
                />
              )}
            </div>
          </div>
          {drag && (held || heldGroup) && (
            <div
              ref={floatingRef}
              className="sb-today-editor-floating"
              aria-hidden="true"
              style={{
                top: `${drag.top}px`,
                left: `${drag.left}px`,
                width: `${drag.width}px`,
              }}
            >
              <div className="sb-today-editor-item-content" inert>
                {heldGroup ? (
                  <GroupCopy
                    group={heldGroup}
                    customization={record}
                    context={churchSectionContext(screen, record, "edit")}
                  />
                ) : (
                  <SectionContent
                    section={held!}
                    screen={screen}
                    context={churchSectionContext(screen, record, "edit")}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </TimeProvider>
      {mode.value === "edit" && picked && selected.value && (
        <SelectionBar
          id={selected.value}
          layout={layout}
          customization={record}
          onMove={(direction) =>
            save(
              selected.value === CHURCH_GROUP_ID
                ? moveTodayGroup(layout, direction)
                : moveTodaySection(layout, selected.value!, direction)
            )
          }
          onSetHidden={(hidden) => actions.setHidden(selected.value!, hidden)}
          onRemove={() => {
            save(removeChurchTodaySection(layout, selected.value!));
            select(null);
          }}
          onEdit={() => {
            settingsOpen.value = true;
          }}
          onClose={() => select(null)}
        />
      )}
      {addOpen.value && (
        <AddSectionSheet
          layout={layout}
          customization={record}
          onAdd={add}
          onClose={() => {
            addOpen.value = false;
          }}
        />
      )}
      {settingsOpen.value && picked && selected.value && (
        <SectionSettingsSheet
          state={state}
          layout={layout}
          customization={record}
          id={selected.value}
          onSave={save}
          onClose={() => {
            settingsOpen.value = false;
          }}
        />
      )}
    </div>
  );
}

interface EditorActions {
  selected: string | null;
  select: (id: string | null) => void;
  openAdd: () => void;
  isFull: boolean;
  setHidden: (id: string, hidden: boolean) => void;
  dragging: TodaySectionDrag | null;
  startDrag: (id: string, event: PointerEvent) => void;
}

/** A section's content, as the Today screen draws it. */
function SectionContent(props: {
  section: PersonalTodaySection | ChurchTodaySection;
  screen: TodayScreenProps;
  context: ChurchSectionContext;
}) {
  const { section } = props;
  return isChurchTodaySection(section) ? (
    <ChurchSection section={section} context={props.context} />
  ) : (
    <PersonalTodaySectionView
      type={section.type}
      props={props.screen}
      mode="edit"
    />
  );
}

/** The church group as it's drawn in the editor, for the copy a drag holds. */
function GroupCopy(props: {
  group: ChurchTodayGroup;
  customization: SeedBibleCustomization;
  context: ChurchSectionContext;
}) {
  const heading = useChurchGroupHeading(props.group, props.customization.name);
  return (
    <div className="sb-today-editor-group">
      <div className="sb-today-church-group-header">
        <h2 className="sb-today-church-group-heading" dir="auto">
          {heading}
        </h2>
      </div>
      {props.group.sections.map((section) => (
        <div key={section.id} className="sb-today-editor-item">
          <ChurchSection section={section} context={props.context} />
        </div>
      ))}
    </div>
  );
}

function EditableLayout(props: {
  layout: TodayLayout;
  screen: TodayScreenProps;
  customization: SeedBibleCustomization;
  actions: EditorActions;
}) {
  const { layout, screen, customization, actions } = props;
  const context = churchSectionContext(screen, customization, "edit");
  return (
    <>
      {layout.map((entry) => {
        if ("sections" in entry) {
          return (
            <EditableGroup
              key={CHURCH_GROUP_ID}
              layout={layout}
              customization={customization}
              context={context}
              actions={actions}
            />
          );
        }
        const id = todaySectionId(entry);
        return (
          <EditableItem key={id} id={id} section={entry} actions={actions}>
            <SectionContent section={entry} screen={screen} context={context} />
          </EditableItem>
        );
      })}
    </>
  );
}

/** Enter and Space pick a section, as a click does. */
function onPickKey(event: KeyboardEvent, pick: () => void) {
  if (event.target === event.currentTarget) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      pick();
    }
  }
}

function EditableGroup(props: {
  layout: TodayLayout;
  customization: SeedBibleCustomization;
  context: ChurchSectionContext;
  actions: EditorActions;
}) {
  const { layout, customization, context, actions } = props;
  const { t } = useI18n();
  const group = findChurchTodayGroup(layout)!;
  const heading = useChurchGroupHeading(group, customization.name);
  const isSelected = actions.selected === CHURCH_GROUP_ID;
  const pick = () => actions.select(CHURCH_GROUP_ID);
  if (actions.dragging?.id === CHURCH_GROUP_ID) {
    return (
      <div
        className="sb-today-editor-drop"
        style={{ height: `${actions.dragging.height}px` }}
      />
    );
  }
  return (
    // A click or a drag on the group outside its sections is for the group;
    // the sections inside take their own.
    <div
      className={`sb-today-editor-group${isSelected ? " sb-today-editor-selected" : ""}`}
      onClick={pick}
      onPointerDown={(event) => actions.startDrag(CHURCH_GROUP_ID, event)}
    >
      <div
        className="sb-today-church-group-header sb-today-editor-pickable"
        {...{ [DRAG_ID_ATTRIBUTE]: GROUP_START_DRAG_ID }}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        aria-label={t("today-editor-pick-group", {
          heading,
          defaultValue: "Church group: {{heading}}",
        })}
        onKeyDown={(event) => onPickKey(event, pick)}
      >
        <h2 className="sb-today-church-group-heading" dir="auto">
          {heading}
        </h2>
      </div>
      {group.sections.map((section) => (
        <EditableItem
          key={section.id}
          id={section.id}
          section={section}
          actions={actions}
        >
          <ChurchSection section={section} context={context} />
        </EditableItem>
      ))}
      {actions.isFull ? (
        <p
          className="sb-today-church-editor-note"
          {...{ [DRAG_ID_ATTRIBUTE]: GROUP_END_DRAG_ID }}
        >
          {t("today-editor-full", {
            count: TODAY_LAYOUT_LIMITS.churchSections,
            defaultValue:
              "The Today screen can have up to {{count}} of your sections. Remove one to add another.",
          })}
        </p>
      ) : (
        <button
          type="button"
          className="sb-today-editor-add"
          {...{ [DRAG_ID_ATTRIBUTE]: GROUP_END_DRAG_ID }}
          onClick={(event) => {
            event.stopPropagation();
            actions.openAdd();
          }}
        >
          <MaterialIcon aria-hidden="true">add</MaterialIcon>
          {t("today-editor-add-church-section", {
            defaultValue: "Add a section for your church",
          })}
        </button>
      )}
    </div>
  );
}

function sectionName(
  t: Translate,
  section: PersonalTodaySection | ChurchTodaySection
): string {
  return isChurchTodaySection(section)
    ? churchSectionName(t, section.type)
    : personalSectionName(t, section.type);
}

function EditableItem(props: {
  id: string;
  section: PersonalTodaySection | ChurchTodaySection;
  actions: EditorActions;
  children: ComponentChildren;
}) {
  const { id, section, actions } = props;
  const { t } = useI18n();
  const name = sectionName(t, section);
  const isSelected = actions.selected === id;
  const pick = (event?: Event) => {
    event?.stopPropagation();
    actions.select(id);
  };
  const dragProps = {
    [DRAG_ID_ATTRIBUTE]: id,
    onPointerDown: (event: PointerEvent) => actions.startDrag(id, event),
  };

  if (actions.dragging?.id === id) {
    // The landing spot: where the held section would go if let go now.
    return (
      <div
        className="sb-today-editor-drop"
        style={{ height: `${actions.dragging.height}px` }}
        {...{ [DRAG_ID_ATTRIBUTE]: id }}
      />
    );
  }

  if (section.hidden) {
    return (
      <div
        className={`sb-today-editor-hidden sb-today-editor-pickable${isSelected ? " sb-today-editor-selected" : ""}`}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        onClick={pick}
        onKeyDown={(event) => onPickKey(event, () => pick())}
        {...dragProps}
      >
        <span>
          {t("today-editor-hidden-section", {
            name,
            defaultValue: "{{name}} (hidden)",
          })}
        </span>
        <Button
          size="sm"
          variant="ghost"
          icon="visibility"
          onClick={(event: MouseEvent) => {
            event.stopPropagation();
            actions.setHidden(id, false);
          }}
        >
          {t("today-editor-show", { defaultValue: "Show" })}
        </Button>
      </div>
    );
  }

  return (
    <div
      className={`sb-today-editor-item sb-today-editor-pickable${isSelected ? " sb-today-editor-selected" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      aria-label={name}
      onClick={pick}
      onKeyDown={(event) => onPickKey(event, () => pick())}
      {...dragProps}
    >
      {/* Shown as it really looks, but its own buttons and links do nothing
          here: a click anywhere on it picks it. */}
      <div className="sb-today-editor-item-content" inert>
        {props.children}
      </div>
    </div>
  );
}

/**
 * What's picked, along the bottom of the editor, as the playlist editor's
 * bars sit along the bottom of the reader: its name, whose it is and where
 * it is, and what can be done with it.
 */
function SelectionBar(props: {
  id: string;
  layout: TodayLayout;
  customization: SeedBibleCustomization;
  onMove: (direction: -1 | 1) => void;
  onSetHidden: (hidden: boolean) => void;
  onRemove: () => void;
  onEdit: () => void;
  onClose: () => void;
}) {
  const { id, layout } = props;
  const { t } = useI18n();
  const slots = flattenTodayLayout(layout);
  const sectionSlots = slots.filter(
    (slot) => slot.kind === "personal" || slot.kind === "church"
  );

  let icon: string;
  let name: string;
  let detail: string;
  let canMove = false;
  let isFirst = false;
  let isLast = false;
  let hidden: boolean | null = null;
  let removable = false;
  let editable = true;

  if (id === CHURCH_GROUP_ID) {
    const group = findChurchTodayGroup(layout)!;
    icon = "folder_special";
    name =
      group.heading ||
      t("today-church-group-heading", {
        name: props.customization.name,
        defaultValue: "From {{name}}",
      });
    detail = t("today-editor-group-detail", {
      count: group.sections.length,
      defaultValue: "Church group · {{count}} sections",
    });
    const index = layout.indexOf(group);
    canMove = true;
    isFirst = index === 0;
    isLast = index === layout.length - 1;
  } else {
    const section = findTodaySection(layout, id)!;
    const isChurch = isChurchTodaySection(section);
    icon = isChurch ? CHURCH_SECTION_ICONS[section.type] : "auto_awesome";
    name =
      section.type === "announcement" && section.title
        ? section.title
        : sectionName(t, section);
    const position = sectionSlots.findIndex(
      (slot) =>
        (slot.kind === "personal" || slot.kind === "church") &&
        todaySectionId(slot.section) === id
    );
    detail = t("today-editor-section-detail", {
      owner: isChurch
        ? t("today-editor-owner-church", { defaultValue: "Yours" })
        : t("today-editor-owner-seed-bible", { defaultValue: "Seed Bible" }),
      position: position + 1,
      total: sectionSlots.length,
      defaultValue: "{{owner}} · {{position}} of {{total}}",
    });
    const index = findTodaySlot(layout, id);
    canMove = true;
    isFirst = index === 0;
    isLast = index === slots.length - 1;
    hidden = !!section.hidden;
    removable = isChurch;
    editable = isChurch;
  }

  return (
    <div
      className="sb-today-editor-bar"
      role="group"
      aria-label={t("today-editor-selected-section", {
        defaultValue: "Selected section",
      })}
    >
      <span className="sb-today-editor-bar-icon" aria-hidden="true">
        <MaterialIcon>{icon}</MaterialIcon>
      </span>
      <span className="sb-today-editor-bar-text" role="status">
        <span className="sb-today-editor-bar-name" dir="auto">
          {name}
        </span>
        <span className="sb-today-editor-bar-detail">{detail}</span>
      </span>
      <span className="sb-today-editor-bar-actions">
        {canMove && (
          <>
            <IconButton
              icon="arrow_upward"
              size="sm"
              label={t("today-editor-move-up", { defaultValue: "Move up" })}
              disabled={isFirst}
              onClick={() => props.onMove(-1)}
            />
            <IconButton
              icon="arrow_downward"
              size="sm"
              label={t("today-editor-move-down", {
                defaultValue: "Move down",
              })}
              disabled={isLast}
              onClick={() => props.onMove(1)}
            />
          </>
        )}
        {hidden !== null && (
          <IconButton
            icon={hidden ? "visibility" : "visibility_off"}
            size="sm"
            label={
              hidden
                ? t("today-editor-show", { defaultValue: "Show" })
                : t("today-editor-hide", { defaultValue: "Hide" })
            }
            onClick={() => props.onSetHidden(!hidden)}
          />
        )}
        {removable && (
          <IconButton
            icon="delete"
            size="sm"
            label={t("today-editor-remove", { defaultValue: "Remove" })}
            onClick={props.onRemove}
          />
        )}
        {editable && (
          <Button
            className="sb-today-editor-bar-edit"
            variant="primary"
            size="sm"
            shape="pill"
            icon="edit"
            onClick={props.onEdit}
          >
            {t("today-editor-edit", { defaultValue: "Edit" })}
          </Button>
        )}
        <IconButton
          icon="close"
          size="sm"
          label={t("today-editor-deselect", { defaultValue: "Done" })}
          onClick={props.onClose}
        />
      </span>
    </div>
  );
}

/** The "Add a section" sheet, like the playlist editor's "Add a step". */
function AddSectionSheet(props: {
  layout: TodayLayout;
  customization: SeedBibleCustomization;
  onAdd: (type: ChurchTodaySectionType) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const heading = t("today-editor-add-section", {
    defaultValue: "Add a section",
  });
  return (
    <BottomSheet
      className="sb-today-editor-sheet"
      label={heading}
      title={heading}
      portal
      onClose={props.onClose}
    >
      <div className="sb-today-editor-sheet-body">
        <p className="sb-today-editor-add-where">
          {t("today-editor-added-group-end", {
            heading:
              findChurchTodayGroup(props.layout)?.heading ||
              t("today-church-group-heading", {
                name: props.customization.name,
                defaultValue: "From {{name}}",
              }),
            defaultValue: "Added at the end of “{{heading}}”",
          })}
        </p>
        <ul className="sb-today-editor-gallery">
          {CHURCH_TODAY_SECTION_TYPES.map((type) => (
            <li key={type}>
              <button
                type="button"
                className="sb-today-editor-gallery-item"
                onClick={() => props.onAdd(type)}
              >
                <span
                  className="sb-today-editor-gallery-icon"
                  aria-hidden="true"
                >
                  <MaterialIcon>{CHURCH_SECTION_ICONS[type]}</MaterialIcon>
                </span>
                <span className="sb-today-editor-gallery-text">
                  <span className="sb-today-editor-gallery-name">
                    {churchSectionName(t, type)}
                  </span>
                  <span className="sb-today-editor-gallery-description">
                    {churchSectionDescription(t, type)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </BottomSheet>
  );
}

/** The picked section's settings, in a sheet, like a playlist step's "Item settings". */
function SectionSettingsSheet(props: {
  state: SeedBibleState;
  layout: TodayLayout;
  customization: SeedBibleCustomization;
  id: string;
  onSave: (layout: TodayLayout) => void;
  onClose: () => void;
}) {
  const { layout, id, onSave } = props;
  const { t } = useI18n();
  let heading: string;
  let body: ComponentChildren = null;

  if (id === CHURCH_GROUP_ID) {
    const group = findChurchTodayGroup(layout)!;
    heading = t("today-editor-church-group", { defaultValue: "Church group" });
    body = (
      <>
        <TextField
          label={t("today-editor-group-heading", { defaultValue: "Heading" })}
          placeholder={t("today-church-group-heading", {
            name: props.customization.name,
            defaultValue: "From {{name}}",
          })}
          maxLength={TODAY_LAYOUT_LIMITS.heading}
          value={group.heading ?? ""}
          onValueInput={(value) =>
            onSave(updateChurchTodayGroup(layout, { heading: value }))
          }
        />
        <SettingRow
          label={t("today-editor-group-collapsible", {
            defaultValue: "People can fold it away",
          })}
        >
          <Switch
            checked={group.collapsible}
            onToggled={(collapsible) =>
              onSave(updateChurchTodayGroup(layout, { collapsible }))
            }
          />
        </SettingRow>
      </>
    );
  } else {
    const section = findTodaySection(layout, id);
    if (!section || !isChurchTodaySection(section)) {
      return null;
    }
    heading = churchSectionName(t, section.type);
    const update = (changes: ChurchTodaySectionChanges) =>
      onSave(updateChurchTodaySection(layout, section.id, changes));
    body =
      section.type === "announcement" ? (
        <AnnouncementSettings section={section} update={update} />
      ) : section.type === "recentContent" ? (
        <RecentContentSettings
          state={props.state}
          section={section}
          update={update}
        />
      ) : section.type === "featuredContent" ? (
        <FeaturedContentSettings
          state={props.state}
          section={section}
          update={update}
        />
      ) : (
        <ReadingPlanSettings
          state={props.state}
          section={section}
          update={update}
        />
      );
  }

  return (
    <BottomSheet
      className="sb-today-editor-sheet"
      label={heading}
      title={heading}
      portal
      onClose={props.onClose}
    >
      {/* Keyed so a draft kept while typing (the button link) belongs to one section. */}
      <div
        className="sb-today-editor-sheet-body sb-today-editor-settings"
        key={id}
      >
        {body}
      </div>
    </BottomSheet>
  );
}

type UpdateSection = (changes: ChurchTodaySectionChanges) => void;

function AnnouncementSettings(props: {
  section: Extract<ChurchTodaySection, { type: "announcement" }>;
  update: UpdateSection;
}) {
  const { section, update } = props;
  const { t } = useI18n();
  const urlDraft = useSignal(section.buttonUrl ?? "");
  const urlInvalid =
    urlDraft.value.trim() !== "" && !parseWebsiteUrl(urlDraft.value);
  const dateInvalid =
    !!section.startDate &&
    !!section.endDate &&
    section.endDate < section.startDate;
  return (
    <>
      <TextField
        label={t("today-editor-announcement-title", { defaultValue: "Title" })}
        maxLength={TODAY_LAYOUT_LIMITS.announcementTitle}
        value={section.title}
        onValueInput={(title) => update({ title })}
      />
      <TextField
        multiline
        label={t("today-editor-announcement-body", { defaultValue: "Message" })}
        optional
        showCount
        maxLength={TODAY_LAYOUT_LIMITS.announcementBody}
        value={section.body ?? ""}
        onValueInput={(body) => update({ body })}
      />
      <TextField
        label={t("today-editor-button-label", {
          defaultValue: "Button label",
        })}
        optional
        placeholder={t("today-announcement-button", {
          defaultValue: "Learn more",
        })}
        maxLength={TODAY_LAYOUT_LIMITS.buttonLabel}
        value={section.buttonLabel ?? ""}
        onValueInput={(buttonLabel) => update({ buttonLabel })}
      />
      <TextField
        label={t("today-editor-button-link", { defaultValue: "Button link" })}
        optional
        type="url"
        inputMode="url"
        placeholder="https://"
        maxLength={TODAY_LAYOUT_LIMITS.url}
        value={urlDraft.value}
        error={
          urlInvalid
            ? t("today-editor-button-link-invalid", {
                defaultValue: "Enter a web address, like https://example.org",
              })
            : undefined
        }
        onValueInput={(value) => {
          urlDraft.value = value;
          if (value.trim() === "") {
            update({ buttonUrl: undefined });
            return;
          }
          const url = parseWebsiteUrl(value);
          if (url) {
            update({ buttonUrl: url });
          }
        }}
      />
      <div className="sb-today-editor-dates">
        <TextField
          label={t("today-editor-start-date", { defaultValue: "Show from" })}
          optional
          type="date"
          value={section.startDate ?? ""}
          onValueInput={(startDate) => update({ startDate })}
        />
        <TextField
          label={t("today-editor-end-date", { defaultValue: "Show until" })}
          optional
          type="date"
          value={section.endDate ?? ""}
          error={
            dateInvalid
              ? t("today-editor-end-date-invalid", {
                  defaultValue: "Pick a day on or after the first day.",
                })
              : undefined
          }
          onValueInput={(endDate) => update({ endDate })}
        />
      </div>
    </>
  );
}

function RecentContentSettings(props: {
  state: SeedBibleState;
  section: Extract<ChurchTodaySection, { type: "recentContent" }>;
  update: UpdateSection;
}) {
  const { section, update } = props;
  const { t } = useI18n();
  const library = props.state.customContent.activeLibrary.value;
  const counts = Array.from(
    {
      length: TODAY_LAYOUT_LIMITS.maxItems - TODAY_LAYOUT_LIMITS.minItems + 1,
    },
    (_, i) => TODAY_LAYOUT_LIMITS.minItems + i
  );
  return (
    <>
      {!library && (
        <p className="sb-today-editor-note">
          {t("today-recent-content-no-library", {
            defaultValue:
              "This branding has no content library yet. Make one under Content library.",
          })}
        </p>
      )}
      <TextField
        label={t("today-editor-heading", { defaultValue: "Heading" })}
        optional
        placeholder={t("today-recent-content", { defaultValue: "Recent" })}
        maxLength={TODAY_LAYOUT_LIMITS.heading}
        value={section.heading ?? ""}
        onValueInput={(heading) => update({ heading })}
      />
      <SelectField
        label={t("today-editor-category", { defaultValue: "Category" })}
        value={section.categoryId ?? ""}
        onValueChange={(categoryId) => update({ categoryId })}
      >
        <option value="">
          {t("today-editor-category-all", { defaultValue: "All content" })}
        </option>
        {library?.categories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </SelectField>
      <SelectField
        label={t("today-editor-count", { defaultValue: "How many to show" })}
        value={String(section.count)}
        onValueChange={(value) => update({ count: Number(value) })}
      >
        {counts.map((count) => (
          <option key={count} value={String(count)}>
            {count}
          </option>
        ))}
      </SelectField>
    </>
  );
}

function FeaturedContentSettings(props: {
  state: SeedBibleState;
  section: Extract<ChurchTodaySection, { type: "featuredContent" }>;
  update: UpdateSection;
}) {
  const { section, update } = props;
  const { t } = useI18n();
  const library = props.state.customContent.activeLibrary.value;
  return (
    <>
      <p className="sb-today-editor-note">
        {library
          ? t("today-featured-content-how", {
              defaultValue:
                "Shows everything published that you feature on the Today screen. Choose “Feature on the Today screen” on an item, playlist or reading plan in your content library.",
            })
          : t("today-recent-content-no-library", {
              defaultValue:
                "This branding has no content library yet. Make one under Content library.",
            })}
      </p>
      <TextField
        label={t("today-editor-heading", { defaultValue: "Heading" })}
        optional
        placeholder={t("today-featured-content", { defaultValue: "Featured" })}
        maxLength={TODAY_LAYOUT_LIMITS.heading}
        value={section.heading ?? ""}
        onValueInput={(heading) => update({ heading })}
      />
    </>
  );
}

function ReadingPlanSettings(props: {
  state: SeedBibleState;
  section: Extract<ChurchTodaySection, { type: "readingPlan" }>;
  update: UpdateSection;
}) {
  const { section, update } = props;
  const { t } = useI18n();
  const { customContent, customizations } = props.state;
  const libraryRecord =
    customizations.editingCustomization.value?.contentRecordName;
  const libraryPlans = useSignal<readonly ReadingPlanMetadata[]>([]);
  const libraryStatus = useSignal<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    libraryPlans.value = [];
    if (!libraryRecord) {
      libraryStatus.value = "ready";
      return;
    }
    let current = true;
    libraryStatus.value = "loading";
    customContent.listPublishedReadingPlans(libraryRecord).then(
      (loaded) => {
        if (current) {
          libraryPlans.value = loaded;
          libraryStatus.value = "ready";
        }
      },
      (error) => {
        console.error("Failed to load the library's reading plans:", error);
        if (current) {
          libraryStatus.value = "error";
        }
      }
    );
    return () => {
      current = false;
    };
  }, [libraryRecord]);
  const plans = [
    ...libraryPlans.value,
    ...props.state.readingPlans.userReadingPlans.value.filter(
      (plan) => plan.status === "complete"
    ),
  ];
  const options = plans.map((plan) => ({
    locator: getReadingPlanLocator(plan),
    title:
      plan.title ||
      t("untitled-reading-plan", { defaultValue: "Untitled reading plan" }),
  }));
  if (
    section.planLocator &&
    !options.some((option) => option.locator === section.planLocator)
  ) {
    const current = props.state
      .getTodayScreenProps()
      .church.getReadingPlan(section.planLocator).value;
    options.unshift({
      locator: section.planLocator,
      title:
        current?.title ||
        t("today-editor-plan-current", { defaultValue: "The chosen plan" }),
    });
  }
  return (
    <>
      <TextField
        label={t("today-editor-heading", { defaultValue: "Heading" })}
        optional
        placeholder={t("today-reading-plan", {
          defaultValue: "Our reading plan",
        })}
        maxLength={TODAY_LAYOUT_LIMITS.heading}
        value={section.heading ?? ""}
        onValueInput={(heading) => update({ heading })}
      />
      <SelectField
        label={t("today-editor-plan", { defaultValue: "Plan" })}
        hint={t("today-editor-plan-hint", {
          defaultValue: "One of your published reading plans.",
        })}
        value={section.planLocator ?? ""}
        onValueChange={(planLocator) => update({ planLocator })}
      >
        <option value="">
          {t("today-editor-plan-none", { defaultValue: "Choose a plan" })}
        </option>
        {options.map((option) => (
          <option key={option.locator} value={option.locator}>
            {option.title}
          </option>
        ))}
      </SelectField>
      {libraryStatus.value === "error" && (
        <p className="sb-today-editor-note" role="alert">
          {t("today-editor-plan-library-failed", {
            defaultValue:
              "Your content library's reading plans couldn't be loaded.",
          })}
        </p>
      )}
      {libraryStatus.value === "ready" && options.length === 0 && (
        <p className="sb-today-editor-note">
          {t("today-editor-plan-empty", {
            defaultValue:
              "You haven't published a reading plan yet. Make one in your content library, then pick it here.",
          })}
        </p>
      )}
      <TextField
        label={t("today-editor-plan-start-date", {
          defaultValue: "Start date",
        })}
        hint={t("today-editor-plan-start-date-hint", {
          defaultValue:
            "The day everyone begins the plan together. Today then shows everyone which day of the plan it is.",
        })}
        optional
        type="date"
        value={section.startDate ?? ""}
        onValueInput={(startDate) => update({ startDate })}
      />
    </>
  );
}

/** For the phone section list: how many sections the church has added. */
export function todayLayoutSummary(
  t: Translate,
  customization: SeedBibleCustomization
): string {
  const count = flattenTodayLayout(
    resolveTodayLayout(customization.todayLayout)
  ).filter((slot) => slot.kind === "church").length;
  return count === 0
    ? t("today-editor-row-hint-empty", {
        defaultValue: "Add announcements, sermons and a reading plan",
      })
    : t("today-editor-row-hint", {
        count,
        defaultValue: "{{count}} sections of your own",
      });
}
