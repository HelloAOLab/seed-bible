import { useSignal } from "@preact/signals";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import type {
  FeedPreview,
  FeedSettings,
} from "../../managers/CustomContentManager";
import type {
  ContentFeed,
  FeedAutoPublish,
  ImportAudience,
} from "../../managers/customContent/importApi";
import type { ContentCategory } from "../../managers/customContent/schema";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { Checkbox } from "../Checkbox/Checkbox";
import { TextField } from "../TextField/TextField";
import { SelectField } from "../Select/Select";
import { ImportAudienceField, isAudienceComplete } from "./AudienceField";
import "./FeedsSection.css";

type TFunction = ReturnType<typeof useI18n>["t"];
type Run = (action: () => Promise<unknown>) => Promise<boolean>;

/** Entry titles shown when a feed is looked up. */
const PREVIEW_ENTRIES = 5;

/** Why a check failed, from the `code: detail` the import service records. */
function checkError(t: TFunction, lastError: string): string {
  const code = lastError.split(":")[0];
  switch (code) {
    case "feed_not_found":
      return t("custom-content-feed-error-gone", {
        defaultValue: "The feed isn't at this address anymore.",
      });
    case "not_a_feed":
      return t("custom-content-feed-error-not-feed", {
        defaultValue: "The address no longer answers with a feed.",
      });
    case "feed_too_large":
      return t("custom-content-feed-error-too-large", {
        defaultValue: "The feed is too large to read.",
      });
    case "library_not_found":
      return t("custom-content-feed-error-library", {
        defaultValue: "This library couldn't be found.",
      });
    default:
      return t("custom-content-feed-error-unreachable", {
        defaultValue: "The feed couldn't be reached. It will be tried again.",
      });
  }
}

function AutoPublishField(props: {
  id: string;
  value: FeedAutoPublish;
  disabled?: boolean;
  onChange: (value: FeedAutoPublish) => void;
}) {
  const { t } = useI18n();
  return (
    <SelectField
      id={props.id}
      className="sb-ccl-field"
      label={t("custom-content-feed-auto-publish", {
        defaultValue: "New entries",
      })}
      value={props.value}
      disabled={props.disabled}
      onValueChange={(value) => props.onChange(value as FeedAutoPublish)}
    >
      <option value="off">
        {t("custom-content-feed-auto-publish-off", {
          defaultValue: "Wait for my review",
        })}
      </option>
      <option value="with_passage">
        {t("custom-content-feed-auto-publish-passage", {
          defaultValue:
            "Publish when a passage is found, otherwise wait for review",
        })}
      </option>
    </SelectField>
  );
}

function CategoryField(props: {
  id: string;
  categories: readonly ContentCategory[];
  value: string | null;
  disabled?: boolean;
  onChange: (value: string | null) => void;
}) {
  const { t } = useI18n();
  const missing =
    props.value !== null && !props.categories.some((c) => c.id === props.value);
  return (
    <SelectField
      id={props.id}
      className="sb-ccl-field"
      label={t("custom-content-feed-category", {
        defaultValue: "Category for new entries",
      })}
      value={missing ? "" : (props.value ?? "")}
      disabled={props.disabled}
      onValueChange={(value) => props.onChange(value || null)}
    >
      <option value="">
        {t("custom-content-feed-category-none", { defaultValue: "None" })}
      </option>
      {props.categories.map((category) => (
        <option key={category.id} value={category.id}>
          {category.name}
        </option>
      ))}
    </SelectField>
  );
}

function FeedStatus(props: { feed: ContentFeed }) {
  const { feed } = props;
  const { t, language } = useI18n();
  const when = (time: number) =>
    new Date(time).toLocaleString(language, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const lines: string[] = [];
  if (feed.status === "paused_signin") {
    lines.push(
      feed.mine
        ? t("custom-content-feed-paused-mine", {
            defaultValue:
              "Paused because your sign-in ended. Sign in again to start it.",
          })
        : t("custom-content-feed-paused-other", {
            defaultValue:
              "Paused until the person who added it signs in to Seed Bible again.",
          })
    );
  } else if (feed.importing) {
    lines.push(
      t("custom-content-feed-importing", {
        defaultValue: "Adding new entries…",
      })
    );
  } else if (feed.lastError) {
    lines.push(
      t("custom-content-feed-check-failed", {
        reason: checkError(t, feed.lastError),
        defaultValue: "The last check didn't work: {{reason}}",
      })
    );
  } else if (feed.lastCheckedAt !== null) {
    lines.push(
      t("custom-content-feed-checked", {
        date: when(feed.lastCheckedAt),
        defaultValue: "Checked {{date}}",
      })
    );
  } else {
    lines.push(
      t("custom-content-feed-first-check", {
        defaultValue: "Checking for the first time…",
      })
    );
  }
  if (feed.lastImport) {
    lines.push(
      t("custom-content-feed-last-import", {
        date: when(feed.lastImport.at),
        added: feed.lastImport.added,
        published: feed.lastImport.published,
        defaultValue:
          "{{date}}: added {{added}}, of which {{published}} published automatically",
      })
    );
  }
  return (
    <>
      {lines.map((line) => (
        <span key={line} className="sb-cz-hint">
          {line}
        </span>
      ))}
    </>
  );
}

function FeedRow(props: {
  state: SeedBibleState;
  feed: ContentFeed;
  categories: readonly ContentCategory[];
  run: Run;
}) {
  const { state, feed, categories, run } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const busy = useSignal(false);
  const confirming = useSignal(false);
  // Kept here as well as on the feed: choosing "one translation" isn't
  // saved until the translation is picked.
  const audience = useSignal<ImportAudience>(feed.audience ?? {});

  const act = async (action: () => Promise<unknown>) => {
    busy.value = true;
    try {
      await run(action);
    } finally {
      busy.value = false;
    }
  };
  const save = (patch: Partial<FeedSettings>) =>
    act(() =>
      customContent.updateFeed(feed.id, {
        autoPublish: feed.autoPublish,
        categoryId: feed.categoryId,
        ...(feed.audience ? { audience: feed.audience } : {}),
        ...patch,
      })
    );

  return (
    <li className="sb-ccl-feed">
      <span className="sb-ccl-feed-title" dir="auto">
        {feed.title}
      </span>
      <span className="sb-ccl-feed-url sb-cz-hint" dir="ltr">
        {feed.url}
      </span>
      <FeedStatus feed={feed} />
      <AutoPublishField
        id={`sb-ccl-feed-auto-${feed.id}`}
        value={feed.autoPublish}
        disabled={busy.value}
        onChange={(autoPublish) => void save({ autoPublish })}
      />
      <CategoryField
        id={`sb-ccl-feed-category-${feed.id}`}
        categories={categories}
        value={feed.categoryId}
        disabled={busy.value}
        onChange={(categoryId) => void save({ categoryId })}
      />
      <ImportAudienceField
        id={`sb-ccl-feed-audience-${feed.id}`}
        value={audience.value}
        translations={state.bibleData.availableTranslations.value}
        disabled={busy.value}
        onChange={(next) => {
          audience.value = next;
          // A translation filter is saved once its translation is picked.
          if (isAudienceComplete(next)) {
            void save({ audience: next });
          }
        }}
      />
      {confirming.value ? (
        <div className="sb-ccl-import-actions" role="group">
          <span className="sb-cz-hint">
            {t("custom-content-feed-remove-confirm", {
              defaultValue:
                "Stop following this feed? What it already added stays in your library.",
            })}
          </span>
          <Button
            tone="danger"
            disabled={busy.value}
            onClick={() => void act(() => customContent.removeFeed(feed.id))}
          >
            {t("custom-content-feed-remove-yes", {
              defaultValue: "Stop following",
            })}
          </Button>
          <Button
            onClick={() => {
              confirming.value = false;
            }}
          >
            {t("cancel", { defaultValue: "Cancel" })}
          </Button>
        </div>
      ) : (
        <div className="sb-ccl-import-actions">
          <Button
            disabled={busy.value || feed.status !== "active" || feed.importing}
            onClick={() => void act(() => customContent.checkFeed(feed.id))}
          >
            {t("custom-content-feed-check", { defaultValue: "Check now" })}
          </Button>
          <Button
            disabled={busy.value}
            onClick={() => {
              confirming.value = true;
            }}
          >
            {t("custom-content-feed-remove", {
              defaultValue: "Stop following",
            })}
          </Button>
        </div>
      )}
    </li>
  );
}

/** Looks a feed up by its address, then follows it with the chosen settings. */
export function AddFeedForm(props: {
  state: SeedBibleState;
  categories: readonly ContentCategory[];
  run: Run;
  /** Runs once the feed is followed, with its title. */
  onFollowed: (title: string) => void;
}) {
  const { state, categories, run, onFollowed } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const address = useSignal("");
  const preview = useSignal<FeedPreview | null>(null);
  const autoPublish = useSignal<FeedAutoPublish>("with_passage");
  const categoryId = useSignal<string | null>(null);
  const audience = useSignal<ImportAudience>({});
  const importExisting = useSignal(true);
  const busy = useSignal(false);

  const act = async (action: () => Promise<unknown>) => {
    busy.value = true;
    try {
      return await run(action);
    } finally {
      busy.value = false;
    }
  };

  const current = preview.value;
  if (!current) {
    return (
      <>
        <TextField
          id="sb-ccl-feed-url"
          className="sb-ccl-field"
          label={t("custom-content-feed-address", {
            defaultValue: "Feed address",
          })}
          inputMode="url"
          placeholder="https://example.org/feed.xml"
          value={address.value}
          onValueInput={(value) => {
            address.value = value;
          }}
        />
        <div className="sb-ccl-import-actions">
          <Button
            variant="primary"
            disabled={busy.value || !address.value.trim()}
            onClick={() =>
              void act(async () => {
                preview.value = await customContent.findFeed(address.value);
                importExisting.value = true;
              })
            }
          >
            {t("custom-content-feed-find", { defaultValue: "Find feed" })}
          </Button>
        </div>
      </>
    );
  }

  const fresh = current.entries.filter((entry) => !entry.alreadyInLibrary);
  return (
    <div className="sb-ccl-feed-preview">
      <span className="sb-ccl-feed-title" dir="auto">
        {current.title}
      </span>
      <span className="sb-cz-hint">
        {t("custom-content-feed-preview-count", {
          count: current.entries.length,
          already: current.entries.length - fresh.length,
          defaultValue:
            "{{count}} entries in the feed now · {{already}} already in your library",
        })}
      </span>
      {current.entries.length > 0 && (
        <ul className="sb-ccl-feed-entries">
          {current.entries.slice(0, PREVIEW_ENTRIES).map((entry) => (
            <li key={entry.url} dir="auto">
              {entry.title || entry.url}
            </li>
          ))}
        </ul>
      )}
      <AutoPublishField
        id="sb-ccl-feed-new-auto"
        value={autoPublish.value}
        onChange={(value) => {
          autoPublish.value = value;
        }}
      />
      <CategoryField
        id="sb-ccl-feed-new-category"
        categories={categories}
        value={categoryId.value}
        onChange={(value) => {
          categoryId.value = value;
        }}
      />
      <ImportAudienceField
        id="sb-ccl-feed-new-audience"
        value={audience.value}
        translations={state.bibleData.availableTranslations.value}
        onChange={(value) => {
          audience.value = value;
        }}
      />
      {fresh.length > 0 && (
        <Checkbox
          className="sb-ccl-check"
          label={t("custom-content-feed-import-existing", {
            count: fresh.length,
            defaultValue:
              "Also import the {{count}} entries in the feed now (otherwise only entries published from now on)",
          })}
          checked={importExisting.value}
          onToggled={(checked) => {
            importExisting.value = checked;
          }}
        />
      )}
      <p className="sb-cz-hint">
        {t("custom-content-feed-signin-note", {
          defaultValue:
            "The feed is checked about every hour using your sign-in. If you don't open Seed Bible for about two weeks, your sign-in ends and the feed pauses until you're back.",
        })}
      </p>
      <div className="sb-ccl-import-actions">
        <Button
          variant="primary"
          disabled={busy.value || !isAudienceComplete(audience.value)}
          onClick={() =>
            void act(async () => {
              await customContent.addFeed(current, {
                autoPublish: autoPublish.value,
                categoryId: categoryId.value,
                audience: audience.value,
                importExisting: importExisting.value,
              });
              onFollowed(current.title);
            })
          }
        >
          {t("custom-content-feed-follow", { defaultValue: "Follow feed" })}
        </Button>
        <Button
          disabled={busy.value}
          onClick={() => {
            preview.value = null;
          }}
        >
          {t("cancel", { defaultValue: "Cancel" })}
        </Button>
      </div>
    </div>
  );
}

/**
 * The RSS and Atom feeds a library follows, each one's state and settings.
 * Nothing shows until there's one: a feed is followed from "Add content".
 */
export function FeedsSection(props: { state: SeedBibleState; run: Run }) {
  const { state, run } = props;
  const { customContent } = state;
  const { t } = useI18n();
  const categories = customContent.manifest.value?.categories ?? [];
  const feeds = customContent.feeds.value;
  if (feeds.length === 0) {
    return null;
  }

  return (
    <div className="sb-cz-group">
      <h3 className="sb-settings-subheading">
        {t("custom-content-feeds", { defaultValue: "RSS feeds" })}
      </h3>
      <p className="sb-cz-hint">
        {t("custom-content-feeds-hint", {
          defaultValue:
            "Follow the feed of a podcast, blog or video channel, and new entries are added to your library by themselves.",
        })}
      </p>
      <ul className="sb-ccl-feeds">
        {feeds.map((feed) => (
          <FeedRow
            key={feed.id}
            state={state}
            feed={feed}
            categories={categories}
            run={run}
          />
        ))}
      </ul>
    </div>
  );
}
