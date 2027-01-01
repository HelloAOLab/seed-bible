// Reading plans: sessions (one sitting's reading each) that readers work
// through at a pace they pick. A session's readings are the same steps a
// playlist has. A plan is kept in the user's own account, where anyone with
// its link can open it, or in a branding's content library, where it's a
// draft until it's published.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import {
  CADENCE_EVERY_OTHER_DAY,
  CADENCE_ONCE_DAILY,
  CADENCE_THREE_TIMES_DAILY,
  CADENCE_TWICE_DAILY,
  createReadingPlan,
  DEFAULT_CADENCE_OPTIONS,
  finishedReadingPlan,
  formatReadingPlanId,
  READING_PLAN_PROGRESS_MARKER,
  ReadingPlanMetadataSchema,
  ReadingPlanSchema,
  type CadenceOption,
  type PlanReading,
  type ReadingPlan,
  type ReadingPlanMetadata,
  type ReadingPlanSession,
} from "../../../packages/seed-bible/seed-bible/managers/readingPlanSchema";
import {
  CONTENT_READING_PLAN_DRAFT_METADATA_MARKER,
  isContentLibraryRecord,
  PUBLIC_READING_PLAN_METADATA_MARKER,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/schema";
import {
  deleteLibraryReadingPlan,
  writeReadingPlan,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/libraryCollections";
import { ContentLibraryError } from "../../../packages/seed-bible/seed-bible/managers/customContent/publish";
import {
  buildSharedPagePath,
  parseRecordLocator,
} from "../../../packages/seed-bible/seed-bible/managers/SharedPagePath";
import { withCustomizationParam } from "../../../packages/seed-bible/seed-bible/managers/EmbedMode";
import { BrandingEditError, SEED_BIBLE_ORIGIN } from "./branding";
import { fail } from "./branding-service";
import type { ContentService } from "./content-service";
import type { ImageLibrary } from "./image-library";
import { sharedLocatorFrom } from "./showcase-tools";
import { runStructured } from "./branding-tools";
import {
  CollectionNotFoundError,
  coverParam,
  createStepBuilder,
  MAX_DESCRIPTION_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_TITLE_LENGTH,
  NumberedChanges,
  stepFields,
  stepInput,
  stepOutput,
  stepSummary,
  type StepInput,
} from "./steps";

/** Enough for a plan through the whole Bible in a year, in one call. */
const MAX_SESSIONS_PER_CALL = 400;
const MAX_READINGS_PER_SESSION = 50;
const MAX_SESSIONS = 1000;
/** A plan is one data entry, which the server caps at about 500 KB. */
const MAX_READINGS = 2000;
/** Links one call can add or change: each one's page is fetched. */
const MAX_LINKS_PER_CALL = 50;
/** Changes one updateReadingPlan call can make. */
const MAX_CHANGES = 200;
/** Sessions one answer lists, so a year-long plan doesn't flood the chat. */
const SESSIONS_SHOWN = 100;

function locatorOf(
  plan: Pick<ReadingPlanMetadata, "recordName" | "address">
): string {
  return `${plan.recordName}.${plan.address}`;
}

/** Where the copy of a plan that lists and Discover read is stored. */
function metadataAddress(plan: Pick<ReadingPlanMetadata, "address">): string {
  return `${plan.address}_metadata`;
}

/** The link the app's Share button gives, opening in the branding whose library holds it. */
function readingPlanShareLink(plan: ReadingPlanMetadata): string {
  const page = new URL(
    buildSharedPagePath({
      kind: "readingPlan",
      language: "en",
      locator: locatorOf(plan),
      title: plan.title,
    }),
    SEED_BIBLE_ORIGIN
  ).toString();
  return withCustomizationParam(page, plan.customizationLocator);
}

const planParam = z
  .string()
  .min(1)
  .max(2048)
  .describe(
    "The reading plan: its id from createReadingPlan or listReadingPlans, or its share link."
  );

const readingsParam = z
  .array(stepInput)
  .min(1)
  .max(MAX_READINGS_PER_SESSION)
  .describe(
    "What to read, in order: passages (each with an optional note), links or videos, and notes on their own."
  );

const sessionNoteParam = z
  .string()
  .max(MAX_NOTE_LENGTH)
  .describe(
    "A thought or question to reflect on, in plain text, shown on the session’s day in the plan. When a day has several sessions, only the first one’s note shows."
  );

const sessionInput = z.object({
  readings: readingsParam,
  note: sessionNoteParam.optional(),
});

type SessionInput = z.infer<typeof sessionInput>;

const sessionsParam = z
  .array(sessionInput)
  .min(1)
  .max(MAX_SESSIONS_PER_CALL)
  .describe(
    `Sessions, in reading order (at most ${MAX_SESSIONS_PER_CALL} per call, and ${MAX_LINKS_PER_CALL} links among them). A session is one sitting’s reading: a day’s, at one session a day.`
  );

const pacesParam = z
  .array(
    z.enum([
      CADENCE_ONCE_DAILY,
      CADENCE_TWICE_DAILY,
      CADENCE_THREE_TIMES_DAILY,
      CADENCE_EVERY_OTHER_DAY,
    ])
  )
  .min(1)
  .describe(
    "The paces readers can choose from when they start: sessions per day, or one every other day. They can always read at their own pace too. A 30-session plan takes 30 days once-daily and 15 twice-daily."
  );

/** The paces as the plan editor saves them, in its order. */
function cadenceOptionsFor(ids: readonly string[]): CadenceOption[] {
  return DEFAULT_CADENCE_OPTIONS.filter((option) => ids.includes(option.id));
}

const sessionNumber = z
  .number()
  .int()
  .min(1)
  .describe(
    "A session’s number from before this call’s changes, as getReadingPlan lists them (from 1)."
  );

const readingNumber = z
  .number()
  .int()
  .min(1)
  .describe(
    "A reading’s number in its session, from before this call’s changes (from 1)."
  );

const sessionPlacement = {
  before: sessionNumber.optional().describe("Put it just before this session."),
  after: sessionNumber
    .optional()
    .describe(
      "Put it just after this session, and after any already put there in this call."
    ),
};

const readingPlacement = {
  before: readingNumber.optional().describe("Put it just before this reading."),
  after: readingNumber
    .optional()
    .describe(
      "Put it just after this reading, and after any already put there in this call."
    ),
};

const planChange = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("addSessions"),
      sessions: sessionsParam,
      ...sessionPlacement,
    })
    .describe(
      "Add sessions, in order; at the end unless before or after is given."
    ),
  z
    .object({
      action: z.literal("updateSession"),
      session: sessionNumber,
      note: sessionNoteParam.nullable(),
    })
    .describe("Change a session’s note; null removes it."),
  z
    .object({
      action: z.literal("moveSession"),
      session: sessionNumber,
      ...sessionPlacement,
    })
    .describe("Move a session to just before or just after another."),
  z
    .object({
      action: z.literal("deleteSessions"),
      sessions: z.array(sessionNumber).min(1),
    })
    .describe("Delete sessions, with everything in them."),
  z
    .object({
      action: z.literal("addReadings"),
      session: sessionNumber,
      readings: readingsParam,
      ...readingPlacement,
    })
    .describe(
      "Add readings to a session; at its end unless before or after is given."
    ),
  z
    .object({
      action: z.literal("updateReading"),
      session: sessionNumber,
      reading: readingNumber,
      ...stepFields,
    })
    .describe(
      "Change one reading in place. Only the fields passed change; null removes an optional one."
    ),
  z
    .object({
      action: z.literal("moveReading"),
      session: sessionNumber,
      reading: readingNumber,
      toSession: sessionNumber
        .optional()
        .describe(
          "The session to move it to; before and after then name readings there, and without them it goes at the end. Readers who had finished it will see it unread there. Leave it out to move it within its session, which keeps their progress."
        ),
      ...readingPlacement,
    })
    .describe("Move a reading within its session, or to another one."),
  z
    .object({
      action: z.literal("deleteReadings"),
      session: sessionNumber,
      readings: z.array(readingNumber).min(1),
    })
    .describe("Delete readings from a session."),
]);

type PlanChange = z.infer<typeof planChange>;

const planOutputSchema = {
  readingPlan: z.string().describe("Its id, for the other reading plan tools."),
  title: z.string().nullable(),
  description: z.string().nullable(),
  coverImage: z.string().nullable(),
  published: z
    .boolean()
    .describe(
      "Whether it’s finished, rather than a draft. A draft in a library can only be opened by its team."
    ),
  inLibraryOf: z
    .string()
    .nullable()
    .describe(
      "The branding whose content library holds it; its link opens in that branding."
    ),
  paces: z
    .array(z.object({ id: z.string(), label: z.string() }))
    .describe("The paces readers can choose from."),
  sessionCount: z.number().optional(),
  readingCount: z.number().optional(),
  sessions: z
    .array(
      z.object({
        number: z.number(),
        note: z.string().optional(),
        readings: z.array(stepOutput),
      })
    )
    .optional(),
  nextSession: z
    .number()
    .optional()
    .describe(
      "Set when there are more sessions than are listed: pass it to getReadingPlan as fromSession for the next ones."
    ),
  shareLink: z.string().describe("The link the app’s Share button gives."),
  note: z.string().optional(),
  updatedAt: z.string(),
};

function countReadings(sessions: readonly { readings: unknown[] }[]): number {
  return sessions.reduce((sum, session) => sum + session.readings.length, 0);
}

function describeMetadata(plan: ReadingPlanMetadata) {
  const published = plan.status === "complete";
  return {
    readingPlan: locatorOf(plan),
    title: plan.title,
    description: plan.description,
    coverImage: plan.heroImageUrl ?? null,
    published,
    inLibraryOf: plan.customizationLocator ?? null,
    paces: plan.cadenceOptions.map(({ id, label }) => ({ id, label })),
    shareLink: readingPlanShareLink(plan),
    ...(published
      ? {}
      : {
          note: isContentLibraryRecord(plan.recordName)
            ? "A draft: only the library’s team can open it. Publish it with publishReadingPlan before sharing it."
            : "A draft: Seed Bible lists it as unfinished. Finish it with publishReadingPlan before sharing it.",
        }),
    updatedAt: new Date(plan.updatedAtMs).toISOString(),
  };
}

function describePlan(plan: ReadingPlan, fromSession = 1) {
  const start = fromSession - 1;
  const end = start + SESSIONS_SHOWN;
  return {
    ...describeMetadata(plan),
    sessionCount: plan.sessions.length,
    readingCount: countReadings(plan.sessions),
    sessions: plan.sessions.slice(start, end).map((session, i) => ({
      number: start + i + 1,
      ...(session.note ? { note: session.note } : {}),
      readings: session.readings.map((reading, j) =>
        stepSummary(reading.item, j)
      ),
    })),
    ...(end < plan.sessions.length ? { nextSession: end + 1 } : {}),
  };
}

function checkSize(sessions: number, readings: number) {
  if (sessions > MAX_SESSIONS) {
    throw new BrandingEditError(
      `A reading plan can have at most ${MAX_SESSIONS} sessions; this would make ${sessions}.`
    );
  }
  if (readings > MAX_READINGS) {
    throw new BrandingEditError(
      `A reading plan can have at most ${MAX_READINGS} readings; this would make ${readings}.`
    );
  }
}

function checkLinks(links: number) {
  if (links > MAX_LINKS_PER_CALL) {
    throw new BrandingEditError(
      `One call can add at most ${MAX_LINKS_PER_CALL} links; this one has ${links}. Split them over several calls.`
    );
  }
}

function linksIn(sessions: readonly { readings: StepInput[] }[]): number {
  return sessions.reduce(
    (sum, session) =>
      sum + session.readings.filter((step) => step.type === "link").length,
    0
  );
}

export function registerReadingPlanTools(
  server: McpServer,
  options: {
    apiBase: string;
    service: ContentService;
    images: ImageLibrary;
    /** Whether the user agreed to share their saved images. */
    canUseImages: boolean;
    fetchImpl?: typeof fetch;
  }
) {
  const { service } = options;
  const brandings = service.brandings;
  const client = brandings.client;
  const { toItem, updatedItem, savingCover } = createStepBuilder({
    ...options,
    brandings,
  });

  const toReadings = (
    steps: readonly StepInput[],
    label: string
  ): Promise<PlanReading[]> =>
    Promise.all(
      steps.map(async (step, i) => ({
        id: brandings.uuid(),
        item: await toItem(step, `${label}, reading ${i + 1}`),
      }))
    );

  const toSessions = (
    sessions: readonly SessionInput[],
    labelPrefix = ""
  ): Promise<ReadingPlanSession[]> =>
    Promise.all(
      sessions.map(async (session, i) => ({
        id: brandings.uuid(),
        note: session.note?.trim() || null,
        readings: await toReadings(
          session.readings,
          `${labelPrefix}${labelPrefix ? "session" : "Session"} ${i + 1}`
        ),
      }))
    );

  /** The plan `text` names, as it's saved now. */
  const read = async (text: string): Promise<ReadingPlan> => {
    const locator = sharedLocatorFrom("readingPlan", text);
    const parts = locator ? parseRecordLocator(locator) : null;
    if (!parts) {
      throw new BrandingEditError(
        `"${text}" isn’t a Seed Bible reading plan. Use its id from listReadingPlans, or its share link.`
      );
    }
    const result = await client.getData(parts.recordName, parts.address);
    if (!result.success) {
      if (
        result.errorCode === "data_not_found" ||
        result.errorCode === "record_not_found"
      ) {
        throw new CollectionNotFoundError(
          "That reading plan couldn’t be found. It may have been deleted; listReadingPlans shows the ones there are."
        );
      }
      fail(result, "read the reading plan");
    }
    const parsed = ReadingPlanSchema.safeParse(result.data);
    // Where it says it's stored decides what gets overwritten or deleted, so
    // it has to be where it was found.
    if (
      !parsed.success ||
      parsed.data.recordName !== parts.recordName ||
      parsed.data.address !== parts.address
    ) {
      throw new BrandingEditError(
        "That isn’t a reading plan, or it’s saved in a form this server doesn’t understand. Open it in Seed Bible instead."
      );
    }
    return parsed.data;
  };

  /** The plan `text` names, once it's known the user can change it. */
  const readOwn = async (text: string): Promise<ReadingPlan> => {
    const plan = await read(text);
    if (
      plan.recordName !== brandings.userId &&
      !isContentLibraryRecord(plan.recordName)
    ) {
      throw new BrandingEditError(
        `"${plan.title ?? "That reading plan"}" belongs to someone else, so it can’t be changed here.`
      );
    }
    return plan;
  };

  /** Runs a store call, reporting a refusal as the other tools do. */
  const storing = async <T>(
    doing: string,
    body: () => Promise<T>
  ): Promise<T> => {
    try {
      return await body();
    } catch (error) {
      if (error instanceof ContentLibraryError) {
        fail({ errorCode: error.code, errorMessage: error.message }, doing);
      }
      throw error;
    }
  };

  /**
   * Saves `plan` and the metadata lists read, the way the app does. Those are
   * two writes: when only the second fails, even tried again, the error says
   * the plan was saved, so the same changes aren't sent twice.
   */
  const save = async (plan: ReadingPlan): Promise<ReadingPlan> => {
    const checked = ReadingPlanSchema.safeParse(plan);
    if (!checked.success) {
      throw new BrandingEditError(
        `The reading plan couldn’t be saved: ${checked.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")}`
      );
    }
    let planSaved = false;
    const { store } = service;
    const tracked: typeof store = {
      ...store,
      recordData: async (recordName, address, data, marker) => {
        const write = () => store.recordData(recordName, address, data, marker);
        let result = await write();
        if (address === plan.address) {
          planSaved = result.success;
        } else if (!result.success && address === metadataAddress(plan)) {
          result = await write();
        }
        return result;
      },
    };
    await storing("save the reading plan", async () => {
      try {
        await writeReadingPlan(
          tracked,
          plan.recordName,
          checked.data,
          "update the list of reading plans"
        );
      } catch (error) {
        if (!planSaved || !(error instanceof ContentLibraryError)) throw error;
        throw new BrandingEditError(
          `The reading plan was saved (its id is ${locatorOf(plan)}), but Seed Bible’s lists don’t show the change yet. ${error.message}. Don’t create it or send the same changes again: to finish, call updateReadingPlan with this id and only its title.`
        );
      }
    });
    return checked.data;
  };

  server.registerTool(
    "createReadingPlan",
    {
      description:
        "Make a Seed Bible reading plan: a list of sessions, each one sitting’s reading, that readers work through at a pace they choose, with their progress kept. " +
        "For a series to go through in one go rather than over days, use createPlaylist. " +
        "Without brandingId it’s saved in the user’s own account, and once it has sessions it’s finished and anyone with its link can open it right away. " +
        "With brandingId it’s saved in that branding’s content library (create one with createContentLibrary first), opens in the branding’s look, and stays a draft only its team can open until publishReadingPlan. " +
        "Give its sessions here, or change them later with updateReadingPlan. The result has its share link.",
      inputSchema: {
        title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
        description: z
          .string()
          .max(MAX_DESCRIPTION_LENGTH)
          .optional()
          .describe("A sentence or two shown on the plan’s page."),
        coverImage: coverParam.optional(),
        brandingId: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Save it in this branding’s content library (its id from listCustomBrandings), for a ministry’s own plan. Leave it out to save it in the user’s own account."
          ),
        paces: pacesParam
          .optional()
          .describe(`${pacesParam.description} once-daily when left out.`),
        sessions: sessionsParam.optional(),
      },
      outputSchema: planOutputSchema,
    },
    (input) =>
      runStructured(async () => {
        const newSessions = input.sessions ?? [];
        checkSize(newSessions.length, countReadings(newSessions));
        checkLinks(linksIn(newSessions));
        const library = input.brandingId
          ? await service.open(input.brandingId)
          : null;
        const sessions = await toSessions(newSessions);
        const plan: ReadingPlan = {
          ...createReadingPlan(
            library?.recordName ?? brandings.userId,
            brandings.userId,
            brandings.generateId("plan"),
            brandings.timestamp(),
            {
              title: input.title,
              description: input.description?.trim() || null,
              cadenceOptions: cadenceOptionsFor(
                input.paces ?? [CADENCE_ONCE_DAILY]
              ),
              // A plan with nothing to read can't be finished, as in the editor.
              status: library || sessions.length === 0 ? "draft" : "complete",
              sessions,
            }
          ),
          ...(library
            ? {
                customizationLocator: `${library.located.recordName}.${library.located.customization.id}`,
              }
            : {}),
        };
        const saveWith = (heroImageUrl: string | null) =>
          save({ ...plan, heroImageUrl });
        return describePlan(
          input.coverImage
            ? await savingCover(
                input.coverImage,
                () => read(locatorOf(plan)),
                saveWith
              )
            : await saveWith(null)
        );
      })
  );

  /**
   * The sessions after `changes`, applied in order, with every number
   * meaning what had it before any change. Sessions and readings that stay
   * keep their ids: readers' progress is recorded against the two together.
   * Throws, naming the change, if any can't be made.
   */
  const applyChanges = async (
    before: readonly ReadingPlanSession[],
    changes: readonly PlanChange[]
  ): Promise<ReadingPlanSession[]> => {
    interface EditedSession {
      session: ReadingPlanSession;
      readings: NumberedChanges<PlanReading>;
    }
    const plural = (count: number, noun: string) =>
      `${count} ${noun}${count === 1 ? "" : "s"}`;
    const edited = (
      session: ReadingPlanSession,
      name: string
    ): EditedSession => ({
      session,
      readings: new NumberedChanges(
        session.readings,
        "reading",
        `${name} had ${plural(session.readings.length, "reading")}`,
        "getReadingPlan"
      ),
    });
    const sessions = new NumberedChanges(
      before.map((session, i) => edited(session, `session ${i + 1}`)),
      "session",
      `the plan had ${plural(before.length, "session")}`,
      "getReadingPlan"
    );

    for (const [i, change] of changes.entries()) {
      const label = `Change ${i + 1} (${change.action})`;
      switch (change.action) {
        case "addSessions": {
          const added = await toSessions(change.sessions, `${label}, `);
          sessions.add(
            added.map((session) => edited(session, "the new session")),
            change,
            label
          );
          break;
        }
        case "updateSession": {
          const slot = sessions.find(change.session, label);
          slot.value = {
            ...slot.value,
            session: {
              ...slot.value.session,
              note: change.note?.trim() || null,
            },
          };
          break;
        }
        case "moveSession":
          sessions.move(change.session, change, label);
          break;
        case "deleteSessions":
          for (const session of change.sessions) {
            sessions.delete(session, label);
          }
          break;
        case "addReadings": {
          const { readings } = sessions.find(change.session, label).value;
          readings.add(await toReadings(change.readings, label), change, label);
          break;
        }
        case "updateReading": {
          const { readings } = sessions.find(change.session, label).value;
          const slot = readings.find(change.reading, label);
          slot.value = {
            ...slot.value,
            item: await updatedItem(
              slot.value.item,
              change,
              `Reading ${change.reading} of session ${change.session}`
            ),
          };
          break;
        }
        case "moveReading": {
          const { readings } = sessions.find(change.session, label).value;
          if (
            change.toSession === undefined ||
            change.toSession === change.session
          ) {
            readings.move(change.reading, change, label);
            break;
          }
          const target = sessions.find(change.toSession, label).value.readings;
          const moved = readings.take(
            change.reading,
            label,
            `moved to session ${change.toSession}`
          );
          target.add([moved], change, label);
          break;
        }
        case "deleteReadings": {
          const { readings } = sessions.find(change.session, label).value;
          for (const reading of change.readings) {
            readings.delete(reading, label);
          }
          break;
        }
      }
    }
    return sessions.values().map(({ session, readings }) => ({
      ...session,
      readings: readings.values(),
    }));
  };

  /** Links `changes` fetch a page for, counted before any is fetched. */
  const linksInChanges = (changes: readonly PlanChange[]): number =>
    changes.reduce((sum, change) => {
      switch (change.action) {
        case "addSessions":
          return sum + linksIn(change.sessions);
        case "addReadings":
          return sum + linksIn([change]);
        case "updateReading":
          return sum + (change.url === undefined ? 0 : 1);
        default:
          return sum;
      }
    }, 0);

  server.registerTool(
    "updateReadingPlan",
    {
      description:
        "Change a reading plan in one go: its title, description, cover and paces, and a list of changes to its sessions and their readings, all applied together and saved once. " +
        "Every session and reading number in the changes means the one that had it before this call, as getReadingPlan listed them, so the changes don’t renumber each other. " +
        "If any change can’t be made, nothing is saved. People reading the plan keep their progress on readings that stay in their session, even when they’re updated or reordered or the whole session moves, so prefer that to deleting and adding again. Moving a reading to another session (toSession) clears readers’ check marks for it, so tell the user before doing that to a plan people may have started. " +
        "Sessions left with nothing to read are dropped from a published plan. " +
        "Pass ifUnchangedSince (the updatedAt you last saw) so the call is refused if the plan was saved since you read it; it’s also refused if a save lands while the call is working.",
      inputSchema: {
        readingPlan: planParam,
        title: z.string().trim().min(1).max(MAX_TITLE_LENGTH).optional(),
        description: z
          .string()
          .max(MAX_DESCRIPTION_LENGTH)
          .nullable()
          .optional()
          .describe("null removes it."),
        coverImage: coverParam
          .nullable()
          .optional()
          .describe(`${coverParam.description} null removes it.`),
        paces: pacesParam
          .optional()
          .describe(`${pacesParam.description} Replaces the ones it has.`),
        changes: z
          .array(planChange)
          .min(1)
          .max(MAX_CHANGES)
          .optional()
          .describe(
            `Changes to the sessions and readings, applied in order (at most ${MAX_CHANGES}).`
          ),
        ifUnchangedSince: z
          .string()
          .optional()
          .describe(
            "The plan’s updatedAt from your last getReadingPlan, createReadingPlan or updateReadingPlan. If it was saved since (in Seed Bible, or by another call), the call is refused, nothing is changed, and you’re told to read it again."
          ),
      },
      outputSchema: planOutputSchema,
    },
    (input) =>
      runStructured(async () => {
        if (
          input.title === undefined &&
          input.description === undefined &&
          input.coverImage === undefined &&
          !input.paces &&
          !input.changes
        ) {
          throw new BrandingEditError(
            "Pass something to change: title, description, coverImage, paces or changes."
          );
        }
        let since: number | undefined;
        if (input.ifUnchangedSince !== undefined) {
          since = Date.parse(input.ifUnchangedSince);
          if (Number.isNaN(since)) {
            throw new BrandingEditError(
              `"${input.ifUnchangedSince}" isn’t a time. Pass the updatedAt a reading plan tool answered with.`
            );
          }
        }
        checkLinks(linksInChanges(input.changes ?? []));
        const current = await readOwn(input.readingPlan);
        if (since !== undefined && current.updatedAtMs !== since) {
          throw new BrandingEditError(
            `The reading plan has been changed since ${input.ifUnchangedSince} (it was last saved at ${new Date(current.updatedAtMs).toISOString()}), so nothing was changed. Read it again with getReadingPlan, then send the changes against its current sessions.`
          );
        }
        // The changes first, so a cover isn't uploaded for a call that's refused.
        const sessions = input.changes
          ? await applyChanges(current.sessions, input.changes)
          : current.sessions;
        checkSize(sessions.length, countReadings(sessions));
        if (current.status === "complete" && countReadings(sessions) === 0) {
          throw new BrandingEditError(
            "That would leave a published plan with nothing to read, so nothing was changed. Keep at least one reading, or delete the plan with deleteReadingPlan."
          );
        }
        const cadenceOptions = input.paces
          ? cadenceOptionsFor(input.paces)
          : null;
        const saveWith = async (
          heroImageUrl: ReadingPlan["heroImageUrl"]
        ): Promise<ReadingPlan> => {
          // Fetching previews and the cover can take seconds; a save made
          // meanwhile would be overwritten. The records server can't write
          // only-if-unchanged, so this narrows the gap to the moment between
          // this read and the write.
          const latest = await read(input.readingPlan);
          if (latest.updatedAtMs !== current.updatedAtMs) {
            throw new BrandingEditError(
              `The reading plan was saved by someone else while these changes were being made (at ${new Date(latest.updatedAtMs).toISOString()}), so nothing was changed. Read it again with getReadingPlan, then send the changes against its current sessions.`
            );
          }
          const now = brandings.timestamp();
          const next: ReadingPlan = {
            ...current,
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.description !== undefined
              ? { description: input.description?.trim() || null }
              : {}),
            ...(cadenceOptions
              ? { cadenceOptions, defaultCadenceId: cadenceOptions[0]!.id }
              : {}),
            heroImageUrl,
            sessions,
            updatedAtMs: now,
          };
          return save(
            next.status === "complete" ? finishedReadingPlan(next, now) : next
          );
        };
        return describePlan(
          input.coverImage
            ? await savingCover(
                input.coverImage,
                () => read(input.readingPlan),
                saveWith
              )
            : await saveWith(
                input.coverImage === null ? null : current.heroImageUrl
              )
        );
      })
  );

  /**
   * Whether `plan` and the metadata lists read both have `status`. They
   * differ when an earlier save stopped between the two, which saving again
   * repairs.
   */
  const isSavedAs = async (
    plan: ReadingPlan,
    status: ReadingPlan["status"]
  ): Promise<boolean> => {
    if (plan.status !== status) return false;
    const metadata = await client.getData(
      plan.recordName,
      metadataAddress(plan)
    );
    return (
      metadata.success &&
      (metadata.data as { status?: unknown } | null)?.status === status
    );
  };

  server.registerTool(
    "publishReadingPlan",
    {
      description:
        "Publish a draft reading plan: in a branding’s content library, anyone with its link can then open it; in the user’s own account, it moves from their drafts to their finished plans. unpublish: true takes a library’s plan back to a draft. Publishing needs a title and at least one reading, and drops sessions with nothing to read.",
      inputSchema: {
        readingPlan: planParam,
        unpublish: z
          .boolean()
          .optional()
          .describe(
            "Take a library’s plan back to a draft only its team can open."
          ),
      },
      outputSchema: planOutputSchema,
      annotations: { idempotentHint: true },
    },
    (input) =>
      runStructured(async () => {
        const current = await readOwn(input.readingPlan);
        const now = brandings.timestamp();
        if (input.unpublish) {
          if (!isContentLibraryRecord(current.recordName)) {
            throw new BrandingEditError(
              "A reading plan in the user’s own account can’t be taken back to a draft. Delete it with deleteReadingPlan to take it down."
            );
          }
          return describeMetadata(
            (await isSavedAs(current, "draft"))
              ? current
              : await save({ ...current, status: "draft", updatedAtMs: now })
          );
        }
        if (await isSavedAs(current, "complete")) {
          return describeMetadata(current);
        }
        const finished = finishedReadingPlan(current, now);
        if (!finished.title || finished.sessions.length === 0) {
          throw new BrandingEditError(
            "Give the reading plan a title and at least one reading before publishing it."
          );
        }
        return describeMetadata(await save(finished));
      })
  );

  server.registerTool(
    "deleteReadingPlan",
    {
      description:
        "Delete a reading plan for good, from the user’s own account or a branding’s content library. Its link stops working for everyone, including people part-way through it. This can’t be undone: ask the user first, and pass confirm: true only once they’ve said yes.",
      inputSchema: {
        readingPlan: planParam,
        confirm: z
          .boolean()
          .optional()
          .describe(
            "true once the user has agreed to delete it. Without it, nothing is deleted."
          ),
      },
      outputSchema: {
        deleted: z.string(),
        title: z.string().nullable(),
      },
      annotations: { destructiveHint: true },
    },
    (input) =>
      runStructured(async () => {
        const plan = await readOwn(input.readingPlan);
        if (input.confirm !== true) {
          throw new BrandingEditError(
            `Nothing was deleted. Ask the user to confirm deleting the reading plan "${plan.title ?? "Untitled"}" (${plan.sessions.length} sessions), then call again with confirm: true.`
          );
        }
        await storing("delete the reading plan", () =>
          deleteLibraryReadingPlan(service.store, plan.recordName, plan.address)
        );
        if (plan.recordName === brandings.userId) {
          await forgetOwnProgress(plan);
        }
        return { deleted: locatorOf(plan), title: plan.title };
      })
  );

  /**
   * Erases the user's own progress through a plan of theirs that's gone, as
   * the app does. Best effort: progress left behind matches no plan and
   * shows nowhere, so it doesn't fail the delete.
   */
  const forgetOwnProgress = async (plan: ReadingPlan): Promise<void> => {
    const planId = formatReadingPlanId(plan.recordName, plan.address);
    try {
      const progresses = await client.listAllDataByMarker(
        brandings.userId,
        READING_PLAN_PROGRESS_MARKER
      );
      if (!progresses.success) return;
      await Promise.all(
        progresses.items
          .filter(
            (entry) =>
              (entry.data as { planId?: unknown } | null)?.planId === planId
          )
          .map((entry) => client.eraseData(brandings.userId, entry.address))
      );
    } catch (error) {
      console.warn("Couldn't erase progress through a deleted plan:", error);
    }
  };

  server.registerTool(
    "getReadingPlan",
    {
      description: `Show a reading plan: its title, description, cover, paces, whether it’s published, its sessions with their readings, and its share link. Lists ${SESSIONS_SHOWN} sessions at a time; a longer plan’s answer has nextSession, to pass as fromSession for the rest.`,
      inputSchema: {
        readingPlan: planParam,
        fromSession: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("List sessions from this one on; the first by default."),
      },
      outputSchema: planOutputSchema,
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runStructured(async () =>
        describePlan(await read(input.readingPlan), input.fromSession)
      )
  );

  server.registerTool(
    "listReadingPlans",
    {
      description:
        "List the user’s own reading plans, or with brandingId the ones in that branding’s content library (drafts and published), newest first, each with its share link. getReadingPlan shows one’s sessions.",
      inputSchema: {
        brandingId: z
          .string()
          .min(1)
          .optional()
          .describe("List this branding’s library’s reading plans instead."),
      },
      outputSchema: {
        readingPlans: z.array(z.object(planOutputSchema)),
      },
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runStructured(async () => {
        const recordName = input.brandingId
          ? (await service.open(input.brandingId)).recordName
          : brandings.userId;
        const inLibrary = isContentLibraryRecord(recordName);
        const markers = inLibrary
          ? [
              PUBLIC_READING_PLAN_METADATA_MARKER,
              CONTENT_READING_PLAN_DRAFT_METADATA_MARKER,
            ]
          : [PUBLIC_READING_PLAN_METADATA_MARKER];
        const plans: ReadingPlanMetadata[] = [];
        for (const marker of markers) {
          const result = await client.listAllDataByMarker(recordName, marker);
          if (!result.success) fail(result, "list the reading plans");
          for (const entry of result.items) {
            const parsed = ReadingPlanMetadataSchema.safeParse(entry.data);
            if (!parsed.success) continue;
            plans.push({
              ...parsed.data,
              // In a library its marker decides who can open it, as the app
              // reads it; a person's own drafts have the public marker too.
              ...(inLibrary
                ? {
                    status:
                      marker === CONTENT_READING_PLAN_DRAFT_METADATA_MARKER
                        ? ("draft" as const)
                        : ("complete" as const),
                  }
                : {}),
            });
          }
        }
        plans.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        return { readingPlans: plans.map(describeMetadata) };
      })
  );
}
