// Showcase pages: the page a sample's maker sends the ministry it was made
// for, with a note, the sample's reader in frames, and the way to claim it.
// The token in its link is all it takes to see it, and to remove the sample
// from it, so it's random and only ever handed to the sample's maker.

import {
  createShowcaseRequestSchema,
  showcaseFieldsSchema,
  showcasePassageSchema,
  type Showcase,
  type ShowcaseFields,
} from "../../../packages/seed-bible/seed-bible/managers/customContent/importApi";
import { createCasualOSClient } from "./casualos";
import type { WorkerDeps } from "./deps";
import { escapeDiscordMarkdown, postToDiscord } from "./discord";
import { HttpError, readBody, type Caller } from "./http";
import type { Env } from "./platform";
import {
  forgetSampleStatements,
  getSample,
  REMOVAL_HOLD_MS,
  requireStudioAdmin,
  type SampleRow,
} from "./samples";
import { serviceAccountSession } from "./serviceAccounts";

interface ShowcaseRow {
  token: string;
  studio_id: string;
  branding_id: string;
  prepared_for: string;
  note_heading: string | null;
  note: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_user_id: string | null;
  contact_title: string | null;
  contact_signature_url: string | null;
  passage: string | null;
  playlist: string | null;
  reading_plan: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

/** 128 random bits, URL-safe. */
function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function toShowcase(row: ShowcaseRow, sample: SampleRow | null): Showcase {
  const passage = row.passage
    ? showcasePassageSchema.safeParse(JSON.parse(row.passage))
    : null;
  return {
    token: row.token,
    studioId: row.studio_id,
    brandingId: row.branding_id,
    preparedFor: row.prepared_for,
    noteHeading: row.note_heading,
    note: row.note,
    contact: row.contact_name
      ? {
          name: row.contact_name,
          email: row.contact_email,
          userId: row.contact_user_id,
          title: row.contact_title,
          signatureUrl: row.contact_signature_url,
        }
      : null,
    passage: passage?.success ? passage.data : null,
    playlist: row.playlist,
    readingPlan: row.reading_plan,
    claimed: !!sample?.claimed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function showcaseByStudio(env: Env, studioId: string) {
  return env.DB.prepare(`SELECT * FROM showcases WHERE studio_id = ?`)
    .bind(studioId)
    .first<ShowcaseRow>();
}

function showcaseByToken(env: Env, token: string) {
  return env.DB.prepare(`SELECT * FROM showcases WHERE token = ?`)
    .bind(token)
    .first<ShowcaseRow>();
}

/** The sample a showcase can be made for or changed on: unclaimed, and the caller manages it. */
async function editableSample(
  env: Env,
  caller: Caller,
  studioId: string
): Promise<SampleRow> {
  await requireStudioAdmin(caller, studioId);
  const sample = await getSample(env, studioId);
  if (!sample) {
    throw new HttpError(
      404,
      "sample_not_found",
      "This team has no sample. Showcases are only for sample brandings."
    );
  }
  if (sample.claimed_at) {
    throw new HttpError(
      409,
      "sample_claimed",
      "This sample was claimed, so its showcase can't be changed."
    );
  }
  return sample;
}

/** The columns `fields` sets; a field left out isn't in the result. */
function columnsFor(fields: ShowcaseFields): Record<string, string | null> {
  const columns: Record<string, string | null> = {};
  if (fields.noteHeading !== undefined) {
    columns.note_heading = fields.noteHeading?.trim() || null;
  }
  if (fields.note !== undefined) {
    columns.note = fields.note?.trim() || null;
  }
  if (fields.contact !== undefined) {
    columns.contact_name = fields.contact?.name.trim() || null;
    columns.contact_email = fields.contact?.email?.trim() || null;
    columns.contact_user_id = fields.contact?.userId || null;
    columns.contact_title = fields.contact?.title?.trim() || null;
    columns.contact_signature_url = fields.contact?.signatureUrl || null;
  }
  if (fields.passage !== undefined) {
    columns.passage = fields.passage ? JSON.stringify(fields.passage) : null;
  }
  if (fields.playlist !== undefined) {
    columns.playlist = fields.playlist;
  }
  if (fields.readingPlan !== undefined) {
    columns.reading_plan = fields.readingPlan;
  }
  return columns;
}

/** `POST /samples/:studioId/showcase`: makes the sample's showcase. One per sample. */
export async function createShowcase(
  request: Request,
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  studioId: string
): Promise<Showcase> {
  const parsed = createShowcaseRequestSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    throw new HttpError(400, "invalid_request", parsed.error.message);
  }
  const sample = await editableSample(env, caller, studioId);
  if (sample.branding_id !== parsed.data.brandingId) {
    throw new HttpError(
      404,
      "sample_not_found",
      "That branding isn't this team's sample."
    );
  }
  if (await showcaseByStudio(env, studioId)) {
    throw new HttpError(
      409,
      "showcase_exists",
      "This sample already has a showcase. Change it instead."
    );
  }
  const now = deps.now();
  const columns = {
    note_heading: null,
    note: null,
    contact_name: null,
    contact_email: null,
    contact_user_id: null,
    contact_title: null,
    contact_signature_url: null,
    passage: null,
    playlist: null,
    reading_plan: null,
    ...columnsFor(parsed.data),
  };
  const token = newToken();
  await env.DB.prepare(
    `INSERT INTO showcases (token, studio_id, branding_id, prepared_for,
       note_heading, note, contact_name, contact_email, contact_user_id, contact_title,
       contact_signature_url, passage, playlist, reading_plan, created_by,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      token,
      studioId,
      sample.branding_id,
      parsed.data.preparedFor,
      columns.note_heading,
      columns.note,
      columns.contact_name,
      columns.contact_email,
      columns.contact_user_id,
      columns.contact_title,
      columns.contact_signature_url,
      columns.passage,
      columns.playlist,
      columns.reading_plan,
      caller.userId,
      now,
      now
    )
    .run();
  return toShowcase((await showcaseByToken(env, token))!, sample);
}

/** `PATCH /samples/:studioId/showcase`: changes the fields sent; null clears one. */
export async function updateShowcase(
  request: Request,
  env: Env,
  deps: WorkerDeps,
  caller: Caller,
  studioId: string
): Promise<Showcase> {
  const parsed = showcaseFieldsSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    throw new HttpError(400, "invalid_request", parsed.error.message);
  }
  const sample = await editableSample(env, caller, studioId);
  const existing = await showcaseByStudio(env, studioId);
  if (!existing) {
    throw new HttpError(
      404,
      "showcase_not_found",
      "This sample has no showcase yet. Make one first."
    );
  }
  const columns = columnsFor(parsed.data);
  const names = Object.keys(columns);
  await env.DB.prepare(
    `UPDATE showcases SET ${[...names, "updated_at"]
      .map((name) => `${name} = ?`)
      .join(", ")} WHERE token = ?`
  )
    .bind(...names.map((name) => columns[name]!), deps.now(), existing.token)
    .run();
  return toShowcase((await showcaseByToken(env, existing.token))!, sample);
}

/** `GET /samples/:studioId/showcase`: the sample's showcase, for its managers. */
export async function getStudioShowcase(
  env: Env,
  caller: Caller,
  studioId: string
): Promise<Showcase | null> {
  await requireStudioAdmin(caller, studioId);
  const row = await showcaseByStudio(env, studioId);
  return row ? toShowcase(row, await getSample(env, studioId)) : null;
}

/** `GET /showcases/:token`, signed out: the page, for anyone with its link. */
export async function getShowcase(env: Env, token: string): Promise<Showcase> {
  const row = await showcaseByToken(env, token);
  if (!row) {
    throw new HttpError(
      404,
      "showcase_not_found",
      "This preview has been removed, or the link is wrong."
    );
  }
  return toShowcase(row, await getSample(env, row.studio_id));
}

/**
 * `POST /showcases/:token/remove`, signed out: the ministry turning the
 * sample down. As the studio's service account, deletes the sample's
 * branding, then forgets the sample and its showcase. A claimed sample is
 * the ministry's own and is deleted in Seed Bible instead.
 */
export async function removeShowcase(
  env: Env,
  deps: WorkerDeps,
  token: string
): Promise<{ removed: true }> {
  const row = await showcaseByToken(env, token);
  if (!row) {
    throw new HttpError(
      404,
      "showcase_not_found",
      "This preview has been removed, or the link is wrong."
    );
  }
  const sample = await getSample(env, row.studio_id);
  if (sample?.claimed_at) {
    throw new HttpError(
      409,
      "sample_claimed",
      "This Bible was claimed, so it can only be deleted in Seed Bible."
    );
  }
  if (sample) {
    // Held first, so a claim finishing now can't be left with no branding.
    const now = deps.now();
    const held = await env.DB.prepare(
      `UPDATE samples SET removing_at = ?
       WHERE studio_id = ? AND claimed_at IS NULL
         AND (removing_at IS NULL OR removing_at <= ?)`
    )
      .bind(now, row.studio_id, now - REMOVAL_HOLD_MS)
      .run();
    if (held.meta.changes === 0) {
      if ((await getSample(env, row.studio_id))?.claimed_at) {
        throw new HttpError(
          409,
          "sample_claimed",
          "This Bible was claimed, so it can only be deleted in Seed Bible."
        );
      }
      throw new HttpError(
        409,
        "remove_in_progress",
        "This preview is already being removed."
      );
    }
    try {
      const service = createCasualOSClient(
        env,
        await serviceAccountSession(env, deps, row.studio_id),
        deps.fetch
      );
      const erased = await service.store.eraseData(
        row.studio_id,
        sample.branding_id
      );
      if (!erased.success && erased.errorCode !== "data_not_found") {
        console.error("Couldn't delete a sample's branding:", erased.errorCode);
        throw new HttpError(
          502,
          "remove_failed",
          "The preview couldn't be removed just now. Please try again."
        );
      }
    } catch (error) {
      // Let go at once, so the ministry can claim it or try again.
      await env.DB.prepare(
        `UPDATE samples SET removing_at = NULL WHERE studio_id = ?`
      )
        .bind(row.studio_id)
        .run();
      throw error;
    }
  }
  await env.DB.batch(forgetSampleStatements(env, row.studio_id));
  await postToDiscord(
    deps,
    env.SAMPLE_CLAIMED_WEBHOOK_URL,
    `The sample prepared for **${escapeDiscordMarkdown(row.prepared_for)}** was removed from its showcase page.`
  );
  return { removed: true };
}
