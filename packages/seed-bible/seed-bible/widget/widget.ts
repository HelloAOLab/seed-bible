import { startWidget } from "./widgetCore";

// Read now: `document.currentScript` is only set while this script first runs.
const script = document.currentScript;
if (script instanceof HTMLScriptElement) {
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    // Blocked by the visitor's settings; dismissals just aren't remembered.
  }
  void startWidget(script, {
    doc: document,
    pageUrl: location.href,
    languages: navigator.languages ?? [navigator.language],
    storage,
    fetch: (input, init) => fetch(input, init),
  });
} else {
  console.warn(
    "Seed Bible widget: load widget.js with a plain <script src> tag, not as a module."
  );
}
