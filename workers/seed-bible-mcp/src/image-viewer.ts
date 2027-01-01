// Shows the user the image a tool returned. On its own, a tool's image only
// goes to the assistant, and the chat app may not show it to the person.
//
// It's a page the chat app opens in a sandboxed frame beside the tool's result,
// following the MCP Apps standard, which ChatGPT and Claude both support:
// https://github.com/modelcontextprotocol/ext-apps
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/** Chat apps cache the page by this address, so a changed page needs a new one. */
const IMAGE_VIEWER_URI = "ui://seed-bible/image-viewer-v1.html";
const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";
/** Where a result's `_meta` repeats its image. */
const IMAGE_META_KEY = "seedbible/image";
/** Repeating a larger image could push the result past a chat app's limit. */
const MAX_REPEATED_LENGTH = 100_000;

/** On a tool whose result the viewer shows. */
export const IMAGE_VIEWER_TOOL_META = {
  ui: { resourceUri: IMAGE_VIEWER_URI },
  // ChatGPT's own name for the same thing.
  "openai/outputTemplate": IMAGE_VIEWER_URI,
};

/**
 * A result's `_meta`, for chat apps that keep image content from the viewer.
 * ChatGPT only promises it a result's `_meta` and structured content.
 */
export function imageViewerResultMeta(mimeType: string, data: string) {
  return data.length <= MAX_REPEATED_LENGTH
    ? { [IMAGE_META_KEY]: { mimeType, data } }
    : undefined;
}

const VIEWER_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Your image</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
img { display: block; max-width: 100%; max-height: 480px; margin: 0 auto; border-radius: 8px; }
p { margin: 0; padding: 12px; text-align: center; }
[hidden] { display: none; }
</style>
</head>
<body>
<p id="status" role="status">Loading image…</p>
<img id="image" alt="Your saved image" hidden>
<script>
const image = document.getElementById("image");
const status = document.getElementById("status");
const send = (message) =>
  window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");

function fail() {
  image.hidden = true;
  status.hidden = false;
  status.textContent = "This image couldn’t be shown.";
}
image.onload = () => {
  status.hidden = true;
  image.hidden = false;
};
image.onerror = fail;

function show(result) {
  const found =
    (result.content || []).find((part) => part.type === "image" && part.data) ||
    (result._meta || {})["${IMAGE_META_KEY}"];
  if (found && /^image\\/(png|jpeg|webp|gif)$/.test(found.mimeType)) {
    image.src = "data:" + found.mimeType + ";base64," + found.data;
  } else {
    fail();
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  const message = event.data || {};
  if (message.id === 1 && message.result) {
    const context = message.result.hostContext || {};
    if (context.theme) document.documentElement.style.colorScheme = context.theme;
    send({ method: "ui/notifications/initialized", params: {} });
    new ResizeObserver(() => {
      const { width, height } = document.body.getBoundingClientRect();
      send({
        method: "ui/notifications/size-changed",
        params: { width: Math.ceil(width), height: Math.ceil(height) },
      });
    }).observe(document.body);
  } else if (message.method === "ui/notifications/tool-result") {
    show(message.params || {});
  } else if (message.method === "ui/notifications/host-context-changed") {
    const theme = (message.params || {}).theme;
    if (theme) document.documentElement.style.colorScheme = theme;
  } else if (message.method && message.id !== undefined) {
    // The chat app asks before closing the frame, and waits for an answer.
    send({ id: message.id, result: {} });
  }
});
send({
  id: 1,
  method: "ui/initialize",
  params: {
    protocolVersion: "2026-01-26",
    appInfo: { name: "Seed Bible image viewer", version: "1.0.0" },
    appCapabilities: {},
  },
});
</script>
</body>
</html>`;

export function registerImageViewer(server: McpServer) {
  server.registerResource(
    "image-viewer",
    IMAGE_VIEWER_URI,
    { title: "Image viewer", mimeType: MCP_APP_MIME_TYPE },
    () => ({
      contents: [
        {
          uri: IMAGE_VIEWER_URI,
          mimeType: MCP_APP_MIME_TYPE,
          text: VIEWER_HTML,
          _meta: { ui: { prefersBorder: true } },
        },
      ],
    })
  );
}
