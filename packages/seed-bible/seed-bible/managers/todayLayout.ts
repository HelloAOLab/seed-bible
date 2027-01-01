import * as z from "zod/v4";

/**
 * A Custom Branding's Today screen: which sections show, in what order, and
 * the church's own sections. Built-in sections keep showing each person their
 * own content; the branding only moves or hides them. Church sections live in
 * one "church group" (a heading people can collapse) or on their own beside
 * the built-in ones.
 */

/** Built-in sections, in their default order. Each one's id is its type. */
export const PERSONAL_TODAY_SECTION_TYPES = [
  "resume",
  "verseOfTheDay",
  "bookmarks",
  "search",
  "friends",
] as const;

export type PersonalTodaySectionType =
  (typeof PERSONAL_TODAY_SECTION_TYPES)[number];

export const CHURCH_TODAY_SECTION_TYPES = [
  "announcement",
  "recentContent",
  "featuredContent",
  "readingPlan",
] as const;

export type ChurchTodaySectionType =
  (typeof CHURCH_TODAY_SECTION_TYPES)[number];

export const TODAY_LAYOUT_LIMITS = {
  churchSections: 12,
  heading: 60,
  announcementTitle: 120,
  announcementBody: 280,
  buttonLabel: 40,
  url: 1024,
  minItems: 1,
  maxItems: 6,
  defaultItems: 3,
} as const;

/** `YYYY-MM-DD`, compared as text against the viewer's own date. */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const webUrlSchema = z
  .url({ protocol: /^https?$/ })
  .max(TODAY_LAYOUT_LIMITS.url);

const headingSchema = z
  .string()
  .max(TODAY_LAYOUT_LIMITS.heading)
  .optional()
  .catch(undefined);

const dateSchema = z.string().regex(DATE_PATTERN).optional().catch(undefined);

const personalSectionSchema = z.object({
  type: z.enum(PERSONAL_TODAY_SECTION_TYPES),
  hidden: z.boolean().optional().catch(undefined),
});

const sectionBase = {
  id: z.string().min(1).max(100),
  hidden: z.boolean().optional().catch(undefined),
};

const announcementSchema = z.object({
  ...sectionBase,
  type: z.literal("announcement"),
  // Without a title it loads as a draft to finish rather than disappearing
  // with everything else that was typed into it.
  title: z.string().max(TODAY_LAYOUT_LIMITS.announcementTitle).catch(""),
  body: z
    .string()
    .max(TODAY_LAYOUT_LIMITS.announcementBody)
    .optional()
    .catch(undefined),
  buttonLabel: z
    .string()
    .max(TODAY_LAYOUT_LIMITS.buttonLabel)
    .optional()
    .catch(undefined),
  buttonUrl: webUrlSchema.optional().catch(undefined),
  startDate: dateSchema,
  endDate: dateSchema,
});

const recentContentSchema = z.object({
  ...sectionBase,
  type: z.literal("recentContent"),
  heading: headingSchema,
  /** A content library category; absent means every category. */
  categoryId: z.string().min(1).max(200).optional().catch(undefined),
  count: z
    .number()
    .int()
    .min(TODAY_LAYOUT_LIMITS.minItems)
    .max(TODAY_LAYOUT_LIMITS.maxItems)
    .catch(TODAY_LAYOUT_LIMITS.defaultItems),
});

/** Everything the library features, so it has nothing to choose. */
const featuredContentSchema = z.object({
  ...sectionBase,
  type: z.literal("featuredContent"),
  heading: headingSchema,
});

const readingPlanSchema = z.object({
  ...sectionBase,
  type: z.literal("readingPlan"),
  heading: headingSchema,
  /** The plan's `recordName.address`; absent until the owner picks one. */
  planLocator: z.string().min(1).max(400).optional().catch(undefined),
  /** The day the church began the plan together; absent shows no shared progress. */
  startDate: dateSchema,
});

const churchSectionSchema = z.discriminatedUnion("type", [
  announcementSchema,
  recentContentSchema,
  featuredContentSchema,
  readingPlanSchema,
]);

export type PersonalTodaySection = z.infer<typeof personalSectionSchema>;
export type AnnouncementTodaySection = z.infer<typeof announcementSchema>;
export type RecentContentTodaySection = z.infer<typeof recentContentSchema>;
export type FeaturedContentTodaySection = z.infer<typeof featuredContentSchema>;
export type ReadingPlanTodaySection = z.infer<typeof readingPlanSchema>;
export type ChurchTodaySection = z.infer<typeof churchSectionSchema>;

export interface ChurchTodayGroup {
  type: "churchGroup";
  /** Absent shows "From {branding name}". */
  heading?: string;
  /** Whether viewers get a button to fold the group away. */
  collapsible: boolean;
  sections: ChurchTodaySection[];
}

export type TodayLayoutEntry =
  | PersonalTodaySection
  | ChurchTodaySection
  | ChurchTodayGroup;

export type TodayLayout = TodayLayoutEntry[];

/** Keeps the entries that parse, so one bad or newer entry loses only itself. */
function parseEach<T>(values: unknown, schema: z.ZodType<T>): T[] {
  if (!Array.isArray(values)) {
    return [];
  }
  return values.flatMap((value) => {
    const parsed = schema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}

const groupSchema = z.object({
  type: z.literal("churchGroup"),
  heading: headingSchema,
  collapsible: z.boolean().catch(true),
  sections: z
    .unknown()
    .transform((sections) => parseEach(sections, churchSectionSchema)),
});

const entrySchema = z.union([
  personalSectionSchema,
  churchSectionSchema,
  groupSchema,
]) as z.ZodType<TodayLayoutEntry>;

/**
 * The stored layout. Entries that don't parse are dropped one by one, and the
 * result is tidied by {@link normalizeTodayLayout}.
 */
export const todayLayoutSchema = z
  .array(z.unknown())
  .max(60)
  .transform((entries) =>
    normalizeTodayLayout(parseEach(entries, entrySchema))
  );

export function isPersonalTodaySection(
  entry: TodayLayoutEntry
): entry is PersonalTodaySection {
  return (PERSONAL_TODAY_SECTION_TYPES as readonly string[]).includes(
    entry.type
  );
}

export function isChurchTodaySection(
  entry: TodayLayoutEntry
): entry is ChurchTodaySection {
  return (CHURCH_TODAY_SECTION_TYPES as readonly string[]).includes(entry.type);
}

export function isChurchTodayGroup(
  entry: TodayLayoutEntry
): entry is ChurchTodayGroup {
  return entry.type === "churchGroup";
}

/** The id the editor selects a section by: a built-in's type, a church section's id. */
export function todaySectionId(
  entry: PersonalTodaySection | ChurchTodaySection
): string {
  return isPersonalTodaySection(entry) ? entry.type : entry.id;
}

/** The id of the church group in the editor. */
export const CHURCH_GROUP_ID = "churchGroup";

function emptyGroup(): ChurchTodayGroup {
  return { type: "churchGroup", collapsible: true, sections: [] };
}

/** The layout of a branding that hasn't set one: Seed Bible's own order, and an empty church group. */
export function defaultTodayLayout(): TodayLayout {
  const [first, ...rest] = PERSONAL_TODAY_SECTION_TYPES;
  return [
    { type: first },
    emptyGroup(),
    ...rest.map((type): PersonalTodaySection => ({ type })),
  ];
}

/**
 * Every built-in section exactly once, exactly one church group, and no more
 * church sections than the limit. A built-in a layout leaves out (one added
 * to Seed Bible after the layout was saved) is added at the end, shown.
 */
export function normalizeTodayLayout(entries: TodayLayout): TodayLayout {
  const seenPersonal = new Set<string>();
  const seenIds = new Set<string>();
  let churchCount = 0;
  const keepChurch = (section: ChurchTodaySection): boolean => {
    if (
      seenIds.has(section.id) ||
      churchCount >= TODAY_LAYOUT_LIMITS.churchSections
    ) {
      return false;
    }
    seenIds.add(section.id);
    churchCount++;
    return true;
  };
  let group: ChurchTodayGroup | null = null;
  const result: TodayLayout = [];
  for (const entry of entries) {
    if (isPersonalTodaySection(entry)) {
      if (!seenPersonal.has(entry.type)) {
        seenPersonal.add(entry.type);
        result.push(entry);
      }
    } else if (isChurchTodayGroup(entry)) {
      const sections = entry.sections.filter(keepChurch);
      if (group) {
        // A second group's sections join the first.
        group.sections.push(...sections);
      } else {
        group = { ...entry, sections };
        result.push(group);
      }
    } else if (keepChurch(entry)) {
      result.push(entry);
    }
  }
  if (!group) {
    const resumeIndex = result.findIndex((entry) => entry.type === "resume");
    result.splice(resumeIndex + 1, 0, emptyGroup());
  }
  for (const type of PERSONAL_TODAY_SECTION_TYPES) {
    if (!seenPersonal.has(type)) {
      result.push({ type });
    }
  }
  return result;
}

/** A branding's layout, or the default when it has none. */
export function resolveTodayLayout(
  layout: TodayLayout | undefined
): TodayLayout {
  return layout ? normalizeTodayLayout(layout) : defaultTodayLayout();
}

/**
 * The layout as one list, the church group shown by its start and end. The
 * editor's arrows and "add here" buttons work on this list, so moving a
 * church section past the group's edge takes it in or out of the group.
 */
export type TodayLayoutSlot =
  | { kind: "personal"; section: PersonalTodaySection; inGroup: false }
  | { kind: "church"; section: ChurchTodaySection; inGroup: boolean }
  | { kind: "groupStart"; group: ChurchTodayGroup; inGroup: false }
  | { kind: "groupEnd"; group: ChurchTodayGroup; inGroup: false };

export function flattenTodayLayout(layout: TodayLayout): TodayLayoutSlot[] {
  return layout.flatMap((entry): TodayLayoutSlot[] => {
    if (isChurchTodayGroup(entry)) {
      return [
        { kind: "groupStart", group: entry, inGroup: false },
        ...entry.sections.map(
          (section): TodayLayoutSlot => ({
            kind: "church",
            section,
            inGroup: true,
          })
        ),
        { kind: "groupEnd", group: entry, inGroup: false },
      ];
    }
    return isPersonalTodaySection(entry)
      ? [{ kind: "personal", section: entry, inGroup: false }]
      : [{ kind: "church", section: entry, inGroup: false }];
  });
}

function unflattenTodayLayout(slots: TodayLayoutSlot[]): TodayLayout {
  const layout: TodayLayout = [];
  let group: ChurchTodayGroup | null = null;
  for (const slot of slots) {
    switch (slot.kind) {
      case "groupStart":
        group = { ...slot.group, sections: [] };
        layout.push(group);
        break;
      case "groupEnd":
        group = null;
        break;
      case "church":
        if (group) {
          group.sections.push(slot.section);
        } else {
          layout.push(slot.section);
        }
        break;
      case "personal":
        layout.push(slot.section);
        break;
    }
  }
  return layout;
}

function slotId(slot: TodayLayoutSlot): string | null {
  return slot.kind === "personal" || slot.kind === "church"
    ? todaySectionId(slot.section)
    : null;
}

/** Where a section is in the flattened list, or -1. */
export function findTodaySlot(layout: TodayLayout, id: string): number {
  return flattenTodayLayout(layout).findIndex((slot) => slotId(slot) === id);
}

/**
 * Moves a section one step up (-1) or down (1). A church section steps into
 * or out of the group at its edges; a built-in section, which can't go in
 * the group, jumps over it whole. Unchanged when there's nowhere to go.
 */
export function moveTodaySection(
  layout: TodayLayout,
  id: string,
  direction: -1 | 1
): TodayLayout {
  const slots = flattenTodayLayout(layout);
  const from = slots.findIndex((slot) => slotId(slot) === id);
  if (from < 0) {
    return layout;
  }
  const moving = slots[from]!;
  let to = from + direction;
  if (to < 0 || to >= slots.length) {
    return layout;
  }
  if (moving.kind === "personal") {
    const neighbour = slots[to]!;
    if (neighbour.kind === "groupStart" || neighbour.kind === "groupEnd") {
      const edge = direction === 1 ? "groupEnd" : "groupStart";
      to = slots.findIndex((slot) => slot.kind === edge);
    }
  }
  const next = slots.slice();
  next.splice(from, 1);
  next.splice(to, 0, moving);
  return unflattenTodayLayout(next);
}

/**
 * Moves a section to before `index` in the flattened list as it is without
 * that section (so `index` counts the others only): where a dragged section
 * is dropped. A built-in section dropped inside the church group, where it
 * can't go, stays put. Unchanged when the section isn't there.
 */
export function moveTodaySectionTo(
  layout: TodayLayout,
  id: string,
  index: number
): TodayLayout {
  const slots = flattenTodayLayout(layout);
  const from = slots.findIndex((slot) => slotId(slot) === id);
  if (from < 0) {
    return layout;
  }
  const moving = slots[from]!;
  const others = slots.filter((_, i) => i !== from);
  const to = Math.max(0, Math.min(index, others.length));
  if (moving.kind === "personal" && isInsideGroup(others, to)) {
    return layout;
  }
  others.splice(to, 0, moving);
  return unflattenTodayLayout(others);
}

/**
 * Moves the church group, with everything in it, one place up (-1) or down
 * (1) among the screen's other sections. Unchanged at either end, or when
 * there's no group.
 */
export function moveTodayGroup(
  layout: TodayLayout,
  direction: -1 | 1
): TodayLayout {
  const from = layout.findIndex(isChurchTodayGroup);
  return from < 0 ? layout : moveTodayGroupTo(layout, from + direction);
}

/**
 * Moves the church group, with everything in it, to before `index` in the
 * layout as it is without the group (so `index` counts the other sections
 * only): where a dragged group is dropped. Unchanged when there's no group.
 */
export function moveTodayGroupTo(
  layout: TodayLayout,
  index: number
): TodayLayout {
  const from = layout.findIndex(isChurchTodayGroup);
  if (from < 0) {
    return layout;
  }
  const others = layout.filter((_, i) => i !== from);
  const to = Math.max(0, Math.min(index, others.length));
  if (to === from) {
    return layout;
  }
  others.splice(to, 0, layout[from]!);
  return others;
}

/** Whether a slot put before `index` would land inside the church group. */
export function isInsideGroup(
  slots: TodayLayoutSlot[],
  index: number
): boolean {
  const start = slots.findIndex((slot) => slot.kind === "groupStart");
  const end = slots.findIndex((slot) => slot.kind === "groupEnd");
  return start >= 0 && index > start && index <= end;
}

/**
 * Adds a church section before the given place in the flattened list (an
 * index from {@link flattenTodayLayout}), or at the end of the church group
 * when `index` is undefined. Unchanged when the layout is full.
 */
export function insertChurchTodaySection(
  layout: TodayLayout,
  section: ChurchTodaySection,
  index?: number
): TodayLayout {
  const slots = flattenTodayLayout(layout);
  const churchCount = slots.filter((slot) => slot.kind === "church").length;
  if (churchCount >= TODAY_LAYOUT_LIMITS.churchSections) {
    return layout;
  }
  const at =
    index === undefined
      ? slots.findIndex((slot) => slot.kind === "groupEnd")
      : Math.max(0, Math.min(index, slots.length));
  const next = slots.slice();
  next.splice(at, 0, { kind: "church", section, inGroup: false });
  return unflattenTodayLayout(next);
}

/** Takes a church section out of the layout. Built-in sections can only be hidden. */
export function removeChurchTodaySection(
  layout: TodayLayout,
  id: string
): TodayLayout {
  return unflattenTodayLayout(
    flattenTodayLayout(layout).filter(
      (slot) => !(slot.kind === "church" && slot.section.id === id)
    )
  );
}

function mapSections(
  layout: TodayLayout,
  map: (
    section: PersonalTodaySection | ChurchTodaySection
  ) => PersonalTodaySection | ChurchTodaySection
): TodayLayout {
  return layout.map((entry) => {
    if (isChurchTodayGroup(entry)) {
      return {
        ...entry,
        sections: entry.sections.map(
          (section) => map(section) as ChurchTodaySection
        ),
      };
    }
    return map(entry);
  });
}

export function setTodaySectionHidden(
  layout: TodayLayout,
  id: string,
  hidden: boolean
): TodayLayout {
  return mapSections(layout, (section) => {
    if (todaySectionId(section) !== id) {
      return section;
    }
    const { hidden: _previous, ...rest } = section;
    return hidden ? { ...rest, hidden: true } : rest;
  });
}

/** Settings of any church section, each optional; a field set to undefined is cleared. */
export type ChurchTodaySectionChanges = Partial<
  ChurchTodaySection extends infer Section
    ? Section extends ChurchTodaySection
      ? Omit<Section, "id" | "type">
      : never
    : never
>;

/** Changes one church section's settings; its id and type stay. */
export function updateChurchTodaySection(
  layout: TodayLayout,
  id: string,
  changes: ChurchTodaySectionChanges
): TodayLayout {
  return mapSections(layout, (section) => {
    if (!isChurchTodaySection(section) || section.id !== id) {
      return section;
    }
    const next = withoutEmptyFields({
      ...section,
      ...changes,
    } as ChurchTodaySection);
    // An announcement's title is required, even while it's still empty.
    return next.type === "announcement"
      ? { ...next, title: next.title ?? "" }
      : next;
  });
}

export function updateChurchTodayGroup(
  layout: TodayLayout,
  changes: Partial<Pick<ChurchTodayGroup, "heading" | "collapsible">>
): TodayLayout {
  return layout.map((entry) =>
    isChurchTodayGroup(entry)
      ? withoutEmptyFields({ ...entry, ...changes })
      : entry
  );
}

/** Drops optional text fields left empty, so they read as "not set". */
function withoutEmptyFields<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, field]) => field !== undefined && field !== ""
    )
  ) as T;
}

/** Finds a section by its editor id. */
export function findTodaySection(
  layout: TodayLayout,
  id: string
): PersonalTodaySection | ChurchTodaySection | null {
  for (const slot of flattenTodayLayout(layout)) {
    if (
      (slot.kind === "personal" || slot.kind === "church") &&
      todaySectionId(slot.section) === id
    ) {
      return slot.section;
    }
  }
  return null;
}

export function findChurchTodayGroup(
  layout: TodayLayout
): ChurchTodayGroup | null {
  return layout.find(isChurchTodayGroup) ?? null;
}

/**
 * The day a layout says everyone began the plan at `planLocator`, or null when
 * it doesn't feature that plan or gives no date.
 */
export function findFeaturedPlanStartDate(
  layout: TodayLayout,
  planLocator: string
): string | null {
  for (const slot of flattenTodayLayout(layout)) {
    if (
      slot.kind === "church" &&
      slot.section.type === "readingPlan" &&
      !slot.section.hidden &&
      slot.section.planLocator === planLocator &&
      slot.section.startDate
    ) {
      return slot.section.startDate;
    }
  }
  return null;
}

/** Whether an announcement is within its dates on `today` (`YYYY-MM-DD`). */
export function isAnnouncementCurrent(
  section: Pick<AnnouncementTodaySection, "startDate" | "endDate">,
  today: string
): boolean {
  return (
    (!section.startDate || section.startDate <= today) &&
    (!section.endDate || today <= section.endDate)
  );
}

/** A date as `YYYY-MM-DD` in the viewer's own time zone. */
export function localDateKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
