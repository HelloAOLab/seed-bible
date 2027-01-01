// The look shared by the pages this server shows people: signing in, and
// uploading an image.
import escapeHtml from "escape-html";

export const NO_STORE = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

const pageHeaders = (nonce: string | null) => ({
  "Content-Type": "text/html; charset=utf-8",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" +
    (nonce ? `; script-src 'nonce-${nonce}'` : ""),
  "Referrer-Policy": "no-referrer",
  ...NO_STORE,
});

/** A small standalone page, such as a step of signing in. */
export function page(
  title: string,
  body: string,
  options: { status?: number; script?: string } = {}
): Response {
  const nonce = options.script ? crypto.randomUUID() : null;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} · Seed Bible</title>
<style>
:root {
  --bg: #fdfaf6; --surface: #ffffff; --text: #1f1a17; --muted: #6b625c;
  --border: #e8e0d8; --accent: #c8602f; --accent-text: #ffffff; --error: #b42318;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #171412; --surface: #211d1a; --text: #f2ece6; --muted: #a89e96;
    --border: #3a332e; --accent: #f0905f; --accent-text: #1f1a17; --error: #ff8a80;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 440px; margin: 0 auto; padding: 48px 16px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 28px 24px; }
.eyebrow { color: var(--accent); font-weight: 600; font-size: 14px; letter-spacing: .02em; }
h1 { font-size: 24px; line-height: 1.25; margin: 4px 0 16px; }
.lead { margin: 0 0 12px; }
.muted { color: var(--muted); font-size: 14px; }
.perms { margin: 0 0 12px; padding-left: 20px; }
.perms li { margin: 4px 0; }
label { display: block; font-weight: 600; margin: 16px 0 6px; }
input[type=email], input[type=file], input:not([type]), input[inputmode] { width: 100%; font: inherit; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); color: var(--text); }
input:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.actions { display: flex; gap: 8px; margin-top: 20px; flex-wrap: wrap; }
button { font: inherit; font-weight: 600; padding: 10px 18px; border-radius: 10px; border: 1px solid var(--accent); background: var(--accent); color: var(--accent-text); cursor: pointer; }
button:disabled { opacity: .6; cursor: default; }
button.secondary { background: transparent; color: var(--text); border-color: var(--border); }
button.link { background: none; border: none; padding: 0; color: var(--accent); font-weight: 500; text-decoration: underline; }
.alt { margin-top: 16px; }
.error { color: var(--error); margin: 8px 0 0; }
footer { margin-top: 20px; text-align: center; }
footer a { color: var(--muted); }
</style>
</head>
<body>
<main>
  <div class="card">
    <div class="eyebrow">Seed Bible</div>
    <h1>${escapeHtml(title)}</h1>
    ${body}
  </div>
  <footer class="muted"><a href="https://seedbible.org">seedbible.org</a></footer>
</main>
${nonce ? `<script nonce="${nonce}">${options.script}</script>\n` : ""}</body>
</html>`;
  return new Response(html, {
    status: options.status ?? 200,
    headers: pageHeaders(nonce),
  });
}
