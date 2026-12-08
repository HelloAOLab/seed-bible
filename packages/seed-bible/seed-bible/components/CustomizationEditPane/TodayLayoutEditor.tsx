import "./TodayLayoutEditor.css";
import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { v4 as uuid } from "uuid";
import { useI18n, type I18nHook } from "../../i18n/I18nManager";
import { parseWebsiteUrl } from "../../managers/customizationModel";
import type { SeedBibleCustomization } from "../../managers/customizationModel";
import { getReadingPlanLocator } from "../../managers/ReadingPlansManager";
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
  isChurchTodaySection,
  moveTodaySection,
  removeChurchTodaySection,
  resolveTodayLayout,
  setTodaySectionHidden,
  todaySectionId,
  updateChurchTodayGroup,
  updateChurchTodaySection,
  type ChurchTodaySection,
  type ChurchTodaySectionType,
  type PersonalTodaySection,
  type PersonalTodaySectionType,
  type TodayLayout,
  type TodayLayoutSlot,
} from "../../managers/todayLayout";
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

type Translate = I18nHook["t"];
type PanelTab = "section" | "add" | "outline";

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
  readingPlan: "event_note",
};

function slotName(t: Translate, slot: TodayLayoutSlot): string {
  switch (slot.kind) {
    case "personal":
      return personalSectionName(t, slot.section.type);
    case "church":
      return slot.section.type === "announcement" && slot.section.title
        ? slot.section.title
        : churchSectionName(t, slot.section.type);
    case "groupStart":
    case "groupEnd":
      return t("today-editor-church-group", { defaultValue: "Church group" });
  }
}

function newChurchSection(type: ChurchTodaySectionType): ChurchTodaySection {
  const id = `section_${uuid()}`;
  switch (type) {
    case "announcement":
      return { id, type, title: "" };
    case "recentContent":
      return { id, type, count: TODAY_LAYOUT_LIMITS.defaultItems };
    case "readingPlan":
      return { id, type };
  }
}

/**
 * The Today screen editor: the real Today screen, where each section can be
 * picked, moved, hidden or removed in place, beside a panel with the picked
 * section's settings, the sections that can be added, and an outline.
 */
export function TodayLayoutEditor(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const mode = useSignal<"edit" | "preview">("edit");
  const selected = useSignal<string | null>(null);
  const tab = useSignal<PanelTab>("outline");
  const insertAt = useSignal<number | null>(null);

  const record = state.customizations.editingCustomization.value;
  if (!record) {
    return null;
  }
  const layout = resolveTodayLayout(record.todayLayout);
  const screen = state.getTodayScreenProps();
  const save = (next: TodayLayout) =>
    state.customizations.updateEditingTodayLayout(next);

  const select = (id: string | null) => {
    selected.value = id;
    insertAt.value = null;
    tab.value = id === null ? "outline" : "section";
  };
  const openAdd = (index: number | null) => {
    insertAt.value = index;
    tab.value = "add";
  };
  const add = (type: ChurchTodaySectionType) => {
    const section = newChurchSection(type);
    save(
      insertChurchTodaySection(layout, section, insertAt.value ?? undefined)
    );
    select(section.id);
  };
  const churchCount = flattenTodayLayout(layout).filter(
    (slot) => slot.kind === "church"
  ).length;
  const isFull = churchCount >= TODAY_LAYOUT_LIMITS.churchSections;

  const actions: EditorActions = {
    selected: selected.value,
    select,
    openAdd,
    isFull,
    move: (id, direction) => save(moveTodaySection(layout, id, direction)),
    setHidden: (id, hidden) => save(setTodaySectionHidden(layout, id, hidden)),
    remove: (id) => {
      save(removeChurchTodaySection(layout, id));
      select(null);
    },
  };

  return (
    <div className="sb-settings-page sb-cz-page sb-today-editor">
      <div className="sb-today-editor-toolbar">
        <p className="sb-today-editor-intro">
          {t("today-editor-intro", {
            defaultValue:
              "Pick a section on the Today screen to change it, or use + to add one. People who open your link see this layout.",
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
      <div className="sb-today-editor-body">
        <TimeProvider>
          <div
            className="sb-today-editor-canvas sb-today-pane"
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
                    layout={layout}
                    screen={screen}
                    customization={record}
                    actions={actions}
                  />
                )}
              </div>
            </div>
          </div>
        </TimeProvider>
        <aside className="sb-today-editor-panel">
          <FilterPills
            aria-label={t("today-editor-panel", {
              defaultValue: "Editor panel",
            })}
            options={[
              {
                value: "section",
                label: t("today-editor-tab-section", {
                  defaultValue: "Section",
                }),
              },
              {
                value: "add",
                label: t("today-editor-tab-add", { defaultValue: "Add" }),
              },
              {
                value: "outline",
                label: t("today-editor-tab-outline", {
                  defaultValue: "Outline",
                }),
              },
            ]}
            value={tab.value}
            onChange={(value) => {
              tab.value = value;
            }}
          />
          {tab.value === "section" && (
            <SectionSettings
              state={state}
              layout={layout}
              customization={record}
              selected={selected.value}
              actions={actions}
              onSave={save}
            />
          )}
          {tab.value === "add" && (
            <AddSectionGallery isFull={isFull} onAdd={add} />
          )}
          {tab.value === "outline" && (
            <LayoutOutline layout={layout} actions={actions} />
          )}
        </aside>
      </div>
    </div>
  );
}

interface EditorActions {
  selected: string | null;
  select: (id: string | null) => void;
  openAdd: (index: number | null) => void;
  isFull: boolean;
  move: (id: string, direction: -1 | 1) => void;
  setHidden: (id: string, hidden: boolean) => void;
  remove: (id: string) => void;
}

function EditableLayout(props: {
  layout: TodayLayout;
  screen: TodayScreenProps;
  customization: SeedBibleCustomization;
  actions: EditorActions;
}) {
  const { layout, screen, customization, actions } = props;
  const context = churchSectionContext(screen, customization, "edit");
  const slots = flattenTodayLayout(layout);
  return (
    <>
      <InsertPoint index={0} actions={actions} />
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
        const index = findTodaySlot(layout, id);
        return (
          <div key={id}>
            <EditableItem
              id={id}
              section={entry}
              isFirst={index === 0}
              isLast={index === slots.length - 1}
              actions={actions}
            >
              {isChurchTodaySection(entry) ? (
                <ChurchSection section={entry} context={context} />
              ) : (
                <PersonalTodaySectionView
                  type={entry.type}
                  props={screen}
                  mode="edit"
                />
              )}
            </EditableItem>
            <InsertPoint index={index + 1} actions={actions} />
          </div>
        );
      })}
    </>
  );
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
  const startIndex = flattenTodayLayout(layout).findIndex(
    (slot) => slot.kind === "groupStart"
  );
  const isSelected = actions.selected === CHURCH_GROUP_ID;
  return (
    <div
      className={`sb-today-editor-group${isSelected ? " sb-today-editor-selected" : ""}`}
    >
      <button
        type="button"
        className="sb-today-editor-label"
        aria-pressed={isSelected}
        onClick={() => actions.select(CHURCH_GROUP_ID)}
      >
        <MaterialIcon aria-hidden="true">folder_special</MaterialIcon>
        <span dir="auto">{heading}</span>
        <span className="sb-today-editor-label-owner">
          {t("today-editor-church-group", { defaultValue: "Church group" })}
        </span>
      </button>
      <InsertPoint index={startIndex + 1} actions={actions} />
      {group.sections.map((section) => {
        const index = findTodaySlot(layout, section.id);
        return (
          <div key={section.id}>
            <EditableItem
              id={section.id}
              section={section}
              isFirst={false}
              isLast={false}
              actions={actions}
            >
              <ChurchSection section={section} context={context} />
            </EditableItem>
            <InsertPoint index={index + 1} actions={actions} />
          </div>
        );
      })}
      {group.sections.length === 0 && (
        <p className="sb-today-church-editor-note">
          {t("today-editor-group-empty", {
            defaultValue:
              "Sections you put here show together under the group's heading.",
          })}
        </p>
      )}
    </div>
  );
}

/** A "+" between two sections, which opens the Add tab to insert there. */
function InsertPoint(props: { index: number; actions: EditorActions }) {
  const { t } = useI18n();
  if (props.actions.isFull) {
    return null;
  }
  return (
    <div className="sb-today-editor-insert">
      <IconButton
        icon="add"
        size="sm"
        label={t("today-editor-insert", {
          defaultValue: "Add a section here",
        })}
        onClick={() => props.actions.openAdd(props.index)}
      />
    </div>
  );
}

function EditableItem(props: {
  id: string;
  section: PersonalTodaySection | ChurchTodaySection;
  isFirst: boolean;
  isLast: boolean;
  actions: EditorActions;
  children: ComponentChildren;
}) {
  const { id, section, actions } = props;
  const { t } = useI18n();
  const isChurch = isChurchTodaySection(section);
  const name = isChurch
    ? churchSectionName(t, section.type)
    : personalSectionName(t, section.type);
  const owner = isChurch
    ? t("today-editor-owner-church", { defaultValue: "Yours" })
    : t("today-editor-owner-seed-bible", { defaultValue: "Seed Bible" });
  const isSelected = actions.selected === id;

  if (section.hidden) {
    return (
      <div className="sb-today-editor-hidden">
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
          onClick={() => actions.setHidden(id, false)}
        >
          {t("today-editor-show", { defaultValue: "Show" })}
        </Button>
      </div>
    );
  }

  return (
    <div
      className={`sb-today-editor-item${isSelected ? " sb-today-editor-selected" : ""}`}
    >
      <div className="sb-today-editor-item-bar">
        <button
          type="button"
          className="sb-today-editor-label"
          aria-pressed={isSelected}
          onClick={() => actions.select(id)}
        >
          <span>{name}</span>
          <span className="sb-today-editor-label-owner">{owner}</span>
        </button>
        {isSelected && (
          <div
            className="sb-today-editor-item-actions"
            role="group"
            aria-label={name}
          >
            <IconButton
              icon="arrow_upward"
              size="sm"
              label={t("today-editor-move-up", { defaultValue: "Move up" })}
              disabled={props.isFirst}
              onClick={() => actions.move(id, -1)}
            />
            <IconButton
              icon="arrow_downward"
              size="sm"
              label={t("today-editor-move-down", {
                defaultValue: "Move down",
              })}
              disabled={props.isLast}
              onClick={() => actions.move(id, 1)}
            />
            <IconButton
              icon="visibility_off"
              size="sm"
              label={t("today-editor-hide", { defaultValue: "Hide" })}
              onClick={() => actions.setHidden(id, true)}
            />
            {isChurch && (
              <IconButton
                icon="delete"
                size="sm"
                label={t("today-editor-remove", { defaultValue: "Remove" })}
                onClick={() => actions.remove(id)}
              />
            )}
          </div>
        )}
      </div>
      {/* The section is shown as it really looks, but its own buttons and
          links do nothing here: picking it is the only thing a click does. */}
      <div
        className="sb-today-editor-item-content"
        inert
        onClick={() => actions.select(id)}
      >
        {props.children}
      </div>
    </div>
  );
}

function AddSectionGallery(props: {
  isFull: boolean;
  onAdd: (type: ChurchTodaySectionType) => void;
}) {
  const { t } = useI18n();
  if (props.isFull) {
    return (
      <p className="sb-today-editor-panel-note">
        {t("today-editor-full", {
          count: TODAY_LAYOUT_LIMITS.churchSections,
          defaultValue:
            "The Today screen can have up to {{count}} of your sections. Remove one to add another.",
        })}
      </p>
    );
  }
  return (
    <ul className="sb-today-editor-gallery">
      {CHURCH_TODAY_SECTION_TYPES.map((type) => (
        <li key={type}>
          <button
            type="button"
            className="sb-today-editor-gallery-item"
            onClick={() => props.onAdd(type)}
          >
            <MaterialIcon aria-hidden="true">
              {CHURCH_SECTION_ICONS[type]}
            </MaterialIcon>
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
  );
}

function LayoutOutline(props: { layout: TodayLayout; actions: EditorActions }) {
  const { t } = useI18n();
  const slots = flattenTodayLayout(props.layout).filter(
    (slot) => slot.kind !== "groupEnd"
  );
  return (
    <ol className="sb-today-editor-outline">
      {slots.map((slot) => {
        const id =
          slot.kind === "groupStart"
            ? CHURCH_GROUP_ID
            : todaySectionId(slot.section);
        const hidden = slot.kind !== "groupStart" && slot.section.hidden;
        return (
          <li
            key={id}
            className={slot.inGroup ? "sb-today-editor-outline-nested" : ""}
          >
            <button
              type="button"
              className="sb-today-editor-outline-item"
              aria-current={props.actions.selected === id || undefined}
              onClick={() => props.actions.select(id)}
            >
              <span dir="auto">{slotName(t, slot)}</span>
              {hidden && (
                <span className="sb-today-editor-label-owner">
                  {t("today-editor-hidden", { defaultValue: "Hidden" })}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function SectionSettings(props: {
  state: SeedBibleState;
  layout: TodayLayout;
  customization: SeedBibleCustomization;
  selected: string | null;
  actions: EditorActions;
  onSave: (layout: TodayLayout) => void;
}) {
  const { layout, selected, onSave } = props;
  const { t } = useI18n();
  if (selected === CHURCH_GROUP_ID) {
    const group = findChurchTodayGroup(layout);
    if (!group) {
      return null;
    }
    return (
      <div className="sb-today-editor-settings">
        <TextField
          label={t("today-editor-group-heading", { defaultValue: "Heading" })}
          placeholder={t("today-church-group-heading", {
            name: props.customization.name,
            defaultValue: "From {{name}}",
          })}
          maxLength={TODAY_LAYOUT_LIMITS.heading}
          value={group.heading ?? ""}
          onValueInput={(heading) =>
            onSave(updateChurchTodayGroup(layout, { heading }))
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
      </div>
    );
  }
  const section = selected ? findTodaySection(layout, selected) : null;
  if (!section) {
    return (
      <p className="sb-today-editor-panel-note">
        {t("today-editor-nothing-selected", {
          defaultValue: "Pick a section on the Today screen to change it.",
        })}
      </p>
    );
  }
  if (!isChurchTodaySection(section)) {
    return (
      <div className="sb-today-editor-settings">
        <h3 className="sb-today-editor-settings-title">
          {personalSectionName(t, section.type)}
        </h3>
        <p className="sb-today-editor-panel-note">
          {t("today-editor-built-in-note", {
            defaultValue:
              "A Seed Bible section, filled in for each person. You can move it or hide it.",
          })}
        </p>
        <SettingRow
          label={t("today-editor-show-section", {
            defaultValue: "Show this section",
          })}
        >
          <Switch
            checked={!section.hidden}
            onToggled={(shown) =>
              props.actions.setHidden(todaySectionId(section), !shown)
            }
          />
        </SettingRow>
      </div>
    );
  }
  const update = (changes: Parameters<typeof updateChurchTodaySection>[2]) =>
    onSave(updateChurchTodaySection(layout, section.id, changes));
  return (
    // Keyed so a draft kept while typing (the button link) belongs to one section.
    <div className="sb-today-editor-settings" key={section.id}>
      <h3 className="sb-today-editor-settings-title">
        {churchSectionName(t, section.type)}
      </h3>
      {section.type === "announcement" && (
        <AnnouncementSettings section={section} update={update} />
      )}
      {section.type === "recentContent" && (
        <RecentContentSettings
          state={props.state}
          section={section}
          update={update}
        />
      )}
      {section.type === "readingPlan" && (
        <ReadingPlanSettings
          state={props.state}
          section={section}
          update={update}
        />
      )}
    </div>
  );
}

type UpdateSection = (
  changes: Parameters<typeof updateChurchTodaySection>[2]
) => void;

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
        <p className="sb-today-editor-panel-note">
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

function ReadingPlanSettings(props: {
  state: SeedBibleState;
  section: Extract<ChurchTodaySection, { type: "readingPlan" }>;
  update: UpdateSection;
}) {
  const { section, update } = props;
  const { t } = useI18n();
  const plans = props.state.readingPlans.userReadingPlans.value.filter(
    (plan) => plan.status === "complete"
  );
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
      {options.length === 0 && (
        <p className="sb-today-editor-panel-note">
          {t("today-editor-plan-empty", {
            defaultValue:
              "You haven't published a reading plan yet. Make one in Reading plans, then pick it here.",
          })}
        </p>
      )}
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
