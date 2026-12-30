import "./LazyScreen.css";
import { signal, type ReadonlySignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { captureEvent } from "../../managers/Utils";
import { useI18n } from "../../i18n/I18nManager";
import { Button } from "../Button/Button";
import { retryChunkImport } from "../CreateAnnotationForm/retryChunkImport";
import { EmptyState } from "../EmptyState/EmptyState";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";

export interface LazyUi<T> {
  /** Whether the last download failed, with no new try under way. */
  failed: ReadonlySignal<boolean>;
  /**
   * Downloads it unless it's here already, resolving to null on failure.
   * Never rejects. Calling it after a failure tries again.
   */
  load: () => Promise<T | null>;
  /** Resolves once it's here, whichever try brings it; never on failure. */
  loaded: Promise<T>;
  /** The module if it's here already, without downloading it. */
  peek: () => T | null;
  /** The module, downloading it once `needed`; null until it's here. */
  use: (needed?: boolean) => T | null;
}

/**
 * A screen's code and CSS, downloaded the first time the screen is shown
 * rather than with the page. `name` identifies it in the console and in the
 * `<name>_load_failed` analytics event.
 *
 * For a screen drawn in several places at once (a pane's title, buttons and
 * body, or a pane and the reader), which should all switch together. That,
 * and being able to say what went wrong and retry, is why this isn't `lazy()`
 * with `<Suspense>`, which suits a single component with no failure notice.
 */
export function createLazyUi<T>(
  name: string,
  importUi: () => Promise<T>
): LazyUi<T> {
  const ui = signal<{ module: T } | null>(null);
  const failed = signal(false);
  let loading: Promise<T | null> | null = null;
  let resolveLoaded: (module: T) => void;
  const loaded = new Promise<T>((resolve) => {
    resolveLoaded = resolve;
  });

  const load = (): Promise<T | null> => {
    const current = ui.peek();
    if (current) {
      return Promise.resolve(current.module);
    }
    if (!loading) {
      const isRetry = failed.peek();
      failed.value = false;
      loading = (isRetry ? retryChunkImport(importUi) : importUi())
        .then((module) => {
          ui.value = { module };
          resolveLoaded(module);
          return module;
        })
        .catch((error: unknown) => {
          console.error(`Failed to load ${name}:`, error);
          captureEvent(`${name}_load_failed`, {
            online: navigator.onLine,
            retry: isRetry,
            error: error instanceof Error ? error.message : String(error),
          });
          failed.value = true;
          return null;
        })
        .finally(() => {
          loading = null;
        });
    }
    return loading;
  };

  const use = (needed = true): T | null => {
    useEffect(() => {
      if (needed) {
        void load();
      }
    }, [needed]);
    return ui.value?.module ?? null;
  };

  return { failed, load, loaded, peek: () => ui.peek()?.module ?? null, use };
}

/** Stands in for a lazy screen while it downloads, or when it couldn't be. */
export function LazyScreenNotice(props: {
  ui: LazyUi<unknown>;
  /** What couldn't be opened, as a sentence. */
  failedTitle: string;
  onClose: () => void;
  /**
   * Offers Close while downloading too, for a screen with no other way out
   * until it arrives: a slow download can go on for minutes without failing.
   */
  closeWhileLoading?: boolean;
}) {
  const { ui, failedTitle, onClose, closeWhileLoading } = props;
  const { t } = useI18n();
  return (
    <div className="sb-lazy-screen-notice">
      {ui.failed.value ? (
        <EmptyState
          size="panel"
          role="alert"
          title={failedTitle}
          action={
            <div className="sb-lazy-screen-notice-actions">
              <Button variant="secondary" onClick={onClose}>
                {t("close", { defaultValue: "Close" })}
              </Button>
              <Button variant="primary" onClick={() => void ui.load()}>
                {t("try-again", { defaultValue: "Try again" })}
              </Button>
            </div>
          }
        >
          {t("screen-load-failed-message", {
            defaultValue: "Check your internet connection and try again.",
          })}
        </EmptyState>
      ) : (
        <>
          <LoadingStatus size="panel">
            {t("loading", { defaultValue: "Loading…" })}
          </LoadingStatus>
          {closeWhileLoading ? (
            <Button variant="secondary" onClick={onClose}>
              {t("close", { defaultValue: "Close" })}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
