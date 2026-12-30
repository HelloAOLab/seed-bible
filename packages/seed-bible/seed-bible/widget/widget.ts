import { startWidget } from "./widgetCore";
import type { WidgetWordsByLanguage } from "./widgetWords";

/** Put in from the translation files by `script/lib/vite-plugin-widget.ts`. */
declare const __WIDGET_WORDS__: WidgetWordsByLanguage;

// Read now: `document.currentScript` is only set while this script first runs.
const script = document.currentScript;
if (script instanceof HTMLScriptElement) {
  let storage: Storage | null = null;
  try {
    // This is the host website's storage. When it's full, safeLocalStorage
    // deletes keys it doesn't know, which here would be the website's own.
    // eslint-disable-next-line no-restricted-properties
    storage = window.localStorage;
  } catch {
    // Blocked by the visitor's settings; dismissals just aren't remembered.
  }
  void startWidget(script, {
    doc: document,
    pageUrl: location.href,
    languages: navigator.languages ?? [navigator.language],
    words: __WIDGET_WORDS__,
    storage,
    fetch: (input, init) => fetch(input, init),
  });
} else {
  console.warn(
    "Seed Bible widget: load widget.js with a plain <script src> tag, not as a module."
  );
}
