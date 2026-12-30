import { useSignal, useSignalEffect } from "@preact/signals";
import { useEffect } from "preact/hooks";
import {
  SandboxError,
  useI18n,
  type SandboxBook,
  type SandboxContext,
  type SandboxPlaylistSummary,
} from "seed-bible/extensions";
import { Button, SelectField, TextField } from "seed-bible/components";
import {
  emptyDraft,
  hasProblems,
  MAX_WEEKS,
  NEW_SERIES,
  newWeek,
  parseDraft,
  seriesItems,
  seriesProblems,
  type SeriesDraft,
  type WeekDraft,
  type WeekProblem,
} from "./series";
import "./SeriesBuilder.css";

export const DRAFT_KEY = "draft";
const DRAFT_SAVE_DELAY_MS = 400;

type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "error"; message: string }
  | {
      kind: "saved";
      playlist: SandboxPlaylistSummary;
      added: boolean;
      count: number;
    };

function WeekEditor({
  week,
  number,
  books,
  problems,
  canRemove,
  onChange,
  onRemove,
}: {
  week: WeekDraft;
  number: number;
  books: SandboxBook[];
  problems: WeekProblem[];
  canRemove: boolean;
  onChange: (patch: Partial<WeekDraft>) => void;
  onRemove: () => void;
}) {
  // The id as written in extension.json rather than sb.extensionId: the lint
  // checks each t("key") against that manifest only when it can read the id.
  const { t } = useI18n("sermon-series");
  const error = (problem: WeekProblem, message: string) =>
    problems.includes(problem) ? message : undefined;
  return (
    <fieldset className="sermon-series-week">
      <legend>{t("week-label", { number })}</legend>
      <TextField
        label={t("week-title")}
        value={week.title}
        maxLength={120}
        onValueInput={(title) => onChange({ title })}
      />
      <SelectField
        label={t("book")}
        value={week.bookId}
        error={error("book", t("book-missing"))}
        onValueChange={(bookId) => onChange({ bookId })}
      >
        <option value="">{t("book-choose")}</option>
        {books.map((book) => (
          <option key={book.id} value={book.id}>
            {book.commonName || book.name}
          </option>
        ))}
      </SelectField>
      <div className="sermon-series-row">
        <TextField
          label={t("chapter")}
          value={week.chapter}
          inputMode="numeric"
          error={error("chapter", t("chapter-invalid"))}
          onValueInput={(chapter) => onChange({ chapter })}
        />
        <TextField
          label={t("from-verse")}
          value={week.fromVerse}
          inputMode="numeric"
          optional
          invalid={problems.includes("verses")}
          onValueInput={(fromVerse) => onChange({ fromVerse })}
        />
        <TextField
          label={t("to-verse")}
          value={week.toVerse}
          inputMode="numeric"
          optional
          invalid={problems.includes("verses")}
          onValueInput={(toVerse) => onChange({ toVerse })}
        />
      </div>
      {problems.includes("verses") && (
        <p className="sermon-series-error" role="alert">
          {t("verses-invalid")}
        </p>
      )}
      <TextField
        label={t("big-idea")}
        value={week.bigIdea}
        multiline
        rows={2}
        maxLength={2000}
        optional
        onValueInput={(bigIdea) => onChange({ bigIdea })}
      />
      <TextField
        label={t("questions")}
        hint={t("questions-hint")}
        value={week.questions}
        multiline
        rows={3}
        maxLength={4000}
        optional
        onValueInput={(questions) => onChange({ questions })}
      />
      <TextField
        label={t("link")}
        hint={t("link-hint")}
        value={week.link}
        type="url"
        maxLength={2000}
        optional
        error={error("link", t("link-invalid"))}
        onValueInput={(link) => onChange({ link })}
      />
      {canRemove && (
        <Button
          variant="ghost"
          size="sm"
          tone="danger"
          icon="delete"
          onClick={onRemove}
        >
          {t("remove-week", { number })}
        </Button>
      )}
    </fieldset>
  );
}

export function SeriesBuilder({ sb }: { sb: SandboxContext }) {
  const { t } = useI18n("sermon-series");
  const draft = useSignal<SeriesDraft | null>(null);
  const books = useSignal<SandboxBook[]>([]);
  /** Null until they've loaded: an empty list means the user has none. */
  const playlists = useSignal<SandboxPlaylistSummary[] | null>(null);
  const playlistsFailed = useSignal(false);
  const showProblems = useSignal(false);
  const status = useSignal<Status>({ kind: "idle" });

  const errorMessage = (error: unknown): string => {
    if (error instanceof SandboxError) {
      switch (error.code) {
        case "unavailable":
          return t("error-unavailable");
        case "not_found":
          return t("error-not-found");
        case "limit_exceeded":
          return t("error-limit");
      }
    }
    return t("error-other", {
      message: error instanceof Error ? error.message : String(error),
    });
  };

  const loadPlaylists = async () => {
    try {
      playlists.value = await sb.playlists.list();
      playlistsFailed.value = false;
    } catch {
      playlistsFailed.value = true;
    }
  };

  useEffect(() => {
    void sb.storage
      .get(DRAFT_KEY)
      .catch(() => null)
      .then((stored) => (draft.value = parseDraft(stored) ?? emptyDraft()));
    void sb.bible
      .books({ translationId: "BSB" })
      .then((result) => (books.value = result.books))
      .catch(() => {});
    void loadPlaylists();
  }, []);

  // A restored draft may name a playlist that's since been deleted.
  useSignalEffect(() => {
    const current = draft.value;
    const own = playlists.value;
    if (
      current &&
      own &&
      current.target !== NEW_SERIES &&
      !own.some((playlist) => playlist.id === current.target)
    ) {
      draft.value = { ...current, target: NEW_SERIES };
    }
  });

  useSignalEffect(() => {
    const current = draft.value;
    if (!current) {
      return;
    }
    const timer = setTimeout(
      () => void sb.storage.set(DRAFT_KEY, current).catch(() => {}),
      DRAFT_SAVE_DELAY_MS
    );
    return () => clearTimeout(timer);
  });

  const current = draft.value;
  if (!current) {
    return <p className="sermon-series">{t("loading")}</p>;
  }

  const update = (patch: Partial<SeriesDraft>) => {
    draft.value = { ...draft.peek()!, ...patch };
    if (status.peek().kind === "error") {
      status.value = { kind: "idle" };
    }
  };
  const updateWeek = (key: string, patch: Partial<WeekDraft>) =>
    update({
      weeks: draft
        .peek()!
        .weeks.map((week) => (week.key === key ? { ...week, ...patch } : week)),
    });

  const problems = seriesProblems(current);
  const visibleProblems = showProblems.value
    ? problems
    : { title: false, weeks: {} };
  const canWrite = sb.permissions.has("playlists:write");
  const addingToExisting = current.target !== NEW_SERIES;
  const saving = status.value.kind === "saving";

  const allowSaving = async () => {
    try {
      if (!(await sb.permissions.request("playlists:write"))) {
        status.value = { kind: "error", message: t("permission-declined") };
      }
    } catch (error) {
      status.value = { kind: "error", message: errorMessage(error) };
    }
  };

  const save = async () => {
    const series = draft.peek()!;
    if (hasProblems(seriesProblems(series))) {
      showProblems.value = true;
      status.value = { kind: "error", message: t("fix-problems") };
      return;
    }
    const items = seriesItems(series, t);
    status.value = { kind: "saving" };
    try {
      const playlist =
        series.target === NEW_SERIES
          ? await sb.playlists.create({
              title: series.title.trim(),
              ...(series.description.trim()
                ? { description: series.description.trim() }
                : {}),
              items,
            })
          : await sb.playlists.addItems(series.target, items);
      if (!playlist) {
        status.value = { kind: "error", message: t("links-declined") };
        return;
      }
      status.value = {
        kind: "saved",
        playlist,
        added: series.target !== NEW_SERIES,
        count: items.length,
      };
      void loadPlaylists();
    } catch (error) {
      status.value = { kind: "error", message: errorMessage(error) };
    }
  };

  const startNew = () => {
    draft.value = emptyDraft();
    showProblems.value = false;
    status.value = { kind: "idle" };
  };

  const saved = status.value.kind === "saved" ? status.value : null;
  if (saved) {
    return (
      <div className="sermon-series">
        <p className="sermon-series-saved" role="status">
          {t(saved.added ? "saved-added" : "saved-new", {
            count: saved.count,
            title: saved.playlist.title || t("untitled-playlist"),
          })}
        </p>
        <div className="sermon-series-actions">
          <Button
            variant="primary"
            icon="link"
            onClick={async () => {
              await sb.clipboard.writeText(saved.playlist.shareUrl);
              await sb.app.toast(t("link-copied"));
            }}
          >
            {t("copy-link")}
          </Button>
          <Button variant="secondary" icon="add" onClick={startNew}>
            {t("start-new")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    // Not a <form>: the extension's frame is sandboxed without
    // allow-forms, so the browser would drop its submit silently.
    <div className="sermon-series">
      <p className="sermon-series-intro">{t("intro")}</p>
      <SelectField
        label={t("save-to")}
        value={current.target}
        onValueChange={(target) => update({ target })}
      >
        <option value={NEW_SERIES}>{t("save-to-new")}</option>
        {(playlists.value ?? []).map((playlist) => (
          <option key={playlist.id} value={playlist.id}>
            {playlist.title || t("untitled-playlist")}
          </option>
        ))}
      </SelectField>
      {playlistsFailed.value && (
        <div className="sermon-series-actions">
          <p className="sermon-series-error" role="alert">
            {t("playlists-failed")}
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadPlaylists()}
          >
            {t("try-again")}
          </Button>
        </div>
      )}
      {!addingToExisting && (
        <>
          <TextField
            label={t("series-title")}
            value={current.title}
            maxLength={200}
            error={
              visibleProblems.title ? t("series-title-missing") : undefined
            }
            onValueInput={(title) => update({ title })}
          />
          <TextField
            label={t("series-description")}
            value={current.description}
            multiline
            rows={2}
            maxLength={2000}
            optional
            onValueInput={(description) => update({ description })}
          />
        </>
      )}
      {current.weeks.map((week, index) => (
        <WeekEditor
          key={week.key}
          week={week}
          number={index + 1}
          books={books.value}
          problems={visibleProblems.weeks[week.key] ?? []}
          canRemove={current.weeks.length > 1}
          onChange={(patch) => updateWeek(week.key, patch)}
          onRemove={() =>
            update({
              weeks: draft.peek()!.weeks.filter(({ key }) => key !== week.key),
            })
          }
        />
      ))}
      {current.weeks.length < MAX_WEEKS ? (
        <Button
          variant="secondary"
          icon="add"
          onClick={() => update({ weeks: [...current.weeks, newWeek()] })}
        >
          {t("add-week")}
        </Button>
      ) : (
        <p className="sermon-series-note">
          {t("week-limit", { max: MAX_WEEKS })}
        </p>
      )}
      <div className="sermon-series-footer">
        {status.value.kind === "error" && (
          <p className="sermon-series-error" role="alert">
            {status.value.message}
          </p>
        )}
        {!canWrite && (
          <p className="sermon-series-note">{t("allow-saving-hint")}</p>
        )}
        <Button
          variant="primary"
          loading={saving}
          onClick={() => void (canWrite ? save() : allowSaving())}
        >
          {canWrite
            ? t(addingToExisting ? "add-to-playlist" : "save-series")
            : t("allow-saving")}
        </Button>
      </div>
    </div>
  );
}
