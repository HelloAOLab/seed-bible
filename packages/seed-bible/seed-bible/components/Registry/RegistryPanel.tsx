import { registryManagementPath } from "../../managers/extensionRegistry";
import { baseLanguageTag, useI18n } from "../../i18n/I18nManager";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Button } from "../Button/Button";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import {
  registryBundlePath,
  type RegistryListing,
} from "../../managers/extensionRegistrySchema";
import {
  categories,
  type ReviewQueue,
  type Submission,
} from "../../registry/contracts";
import { WebsiteAccess } from "./WebsiteAccess";
import "./RegistryPanel.css";

export function canSubmit(state: SeedBibleState) {
  return (
    typeof location !== "undefined" &&
    !!registryManagementPath(
      state.extensions?.registry?.baseUrl,
      location.origin
    )
  );
}
type Action = (
  body: Record<string, unknown>,
  onError?: (message: string) => void
) => Promise<boolean>;
async function encode(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768)
    text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}
function Category({ value }: { value: string }) {
  const { t } = useI18n();

  return (
    <label>
      {t("registry-category")}
      <select name="category">
        {categories.map((x) => (
          <option key={x} value={x} selected={value === x}>
            {t(`extensions-category-${x}`)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Submit({ send }: { send: Action }) {
  const { t } = useI18n();

  const error = useSignal("");
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        error.value = "";
        try {
          const proof =
            (event.submitter as HTMLButtonElement)?.value === "proof";
          const form = event.currentTarget;
          const data = new FormData(form);
          const files: Record<string, string> = {};
          const chosen = data.getAll("files") as File[];
          if (
            chosen.length > 11 ||
            chosen.reduce((n, file) => n + file.size, 0) > 19 * 1024 * 1024
          )
            throw Error(t("registry-choose-the-compiled-files-only"));
          if (chosen.some((file) => file.size > 10 * 1024 * 1024))
            throw Error(t("registry-file-limit"));
          for (const file of chosen) files[file.name] = await encode(file);
          const source = String(data.get("source")).trim() || undefined;
          const input = { source, category: data.get("category"), files };
          const saved = await send(
            {
              action: proof ? "proof" : "submit",
              input,
            },
            (message) => {
              error.value = message;
            }
          );
          if (saved && !proof) form.reset();
        } catch (e) {
          error.value = e instanceof Error ? e.message : String(e);
        }
      }}
    >
      <h3>{t("registry-submit-an-extension")}</h3>
      <p>{t("registry-run-npm-run-package-select")}</p>
      <label>
        {t("registry-compiled-files")}
        <input
          type="file"
          multiple
          required
          name="files"
          accept=".json,.js,.png,.jpg,.jpeg,.webp"
        />
      </label>
      <Category value="other" />
      <details>
        <summary>{t("registry-keep-an-existing-https-source")}</summary>
        <p>{t("registry-for-a-self-hosted-extension")}</p>
        <label>
          {t("registry-manifest-url")}
          <input
            name="source"
            type="url"
            placeholder={t("registry-url-example")}
          />
        </label>
        <Button type="submit" value="proof">
          {t("registry-request-proof")}
        </Button>
      </details>
      <Button type="submit" variant="primary" value="submit">
        {t("registry-submit-for-review")}
      </Button>
      {error.value && <p role="alert">{error.value}</p>}
    </form>
  );
}
function Editor({
  item,
  queue,
  send,
}: {
  item: RegistryListing;
  queue: ReviewQueue;
  send: Action;
}) {
  const { t } = useI18n();

  const feature = item.editorial.feature;
  const error = useSignal("");
  return (
    <details>
      <summary>
        {item.kind === "builtin" ? item.id : item.translations.en.title} ·{" "}
        {queue.hidden.includes(item.id)
          ? t("registry-unlisted")
          : feature
            ? t("registry-featured-number", { rank: feature.rank })
            : t("registry-listed")}
      </summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          error.value = "";
          try {
            const data = new FormData(e.currentTarget);
            const file = data.get("cover") as File | null;
            const rank = data.get("rank");
            const copy: Record<string, string> = {};
            for (const line of String(data.get("copy"))
              .split("\n")
              .filter(Boolean)) {
              const split = line.indexOf("=");
              if (split < 1)
                throw Error(t("registry-use-one-locale-message-per"));
              copy[line.slice(0, split).trim()] = line.slice(split + 1).trim();
            }
            if (file && file.size > 1024 * 1024)
              throw Error(t("registry-choose-a-png-up-to"));
            await send(
              {
                action: "curate",
                id: item.id,
                listed: data.has("listed"),
                revision: queue.revision,
                category: data.get("category"),
                feature: rank
                  ? {
                      rank: Number(rank),
                      copy,
                      png: file?.size ? await encode(file) : undefined,
                    }
                  : undefined,
              },
              (message) => {
                error.value = message;
              }
            );
          } catch (err) {
            error.value = err instanceof Error ? err.message : String(err);
          }
        }}
      >
        <code>{item.id}</code>
        <label>
          <input
            type="checkbox"
            name="listed"
            defaultChecked={!queue.hidden.includes(item.id)}
          />{" "}
          {t("registry-show-in-store")}
        </label>
        <Category value={item.editorial.category} />
        <label>
          {t("registry-featured-rank-clear-to-remove")}
          <input
            type="number"
            min="0"
            name="rank"
            defaultValue={feature?.rank}
          />
        </label>
        <label>
          {t("registry-promotional-copy-one-locale-per")}
          <textarea
            name="copy"
            placeholder={t("registry-copy-example")}
            defaultValue={Object.entries(feature?.copy ?? {})
              .map(([k, v]) => k + "=" + v)
              .join("\n")}
          />
        </label>
        <label>
          {t("registry-artwork-png-up-to-1")}
          <input type="file" name="cover" accept=".png" />
        </label>
        <Button type="submit">{t("registry-save-placement")}</Button>
        {error.value && <p role="alert">{error.value}</p>}
      </form>
    </details>
  );
}
function Entry({
  item,
  queue,
  send,
  admin,
}: {
  item: Submission;
  queue: ReviewQueue;
  send: Action;
  admin: boolean;
}) {
  const { t, language } = useI18n();

  const feedback = useSignal("");
  const { key, release, listing, status } = item;
  const locale = language || "en";
  const copy =
    listing.translations[locale] ??
    listing.translations[baseLanguageTag(locale)] ??
    listing.translations.en;
  const current = queue.listings.find((x) => x.id === listing.id);
  const prior =
    current?.kind === "hosted"
      ? queue.submissions.find(
          (x) =>
            x.release.releaseId === current.releaseId && x.status === "approved"
        )
      : undefined;
  const act = (action: string) =>
    send({
      action,
      key,
      revision: queue.revision,
      releaseId: release.releaseId,
      feedback: feedback.value,
    });
  const preview = (path: string) => send({ action: "preview", key, path });
  const meta = release.extension.meta;
  return (
    <details open={status === "pending"}>
      <summary>
        {copy.title} · {listing.version} · {t(`registry-status-${status}`)}
      </summary>
      <p>{copy.description}</p>
      <p>
        {item.submitted} ·{" "}
        {t(`extensions-category-${listing.editorial.category}`)}
      </p>
      <code>{release.extension.url}</code>
      {item.feedback && (
        <p>
          {t("registry-reviewer-feedback")} {item.feedback}
        </p>
      )}
      {admin && (
        <>
          <p>
            {t("registry-publisher-account")} <bdi>{item.owner}</bdi>
          </p>
          <code>{release.releaseId}</code>
          <WebsiteAccess release={release} published={prior?.release} />
          <details>
            <summary>{t("registry-release-details-and-permissions")}</summary>
            {prior && (
              <>
                <h4>{t("registry-currently-published")}</h4>
                <pre>
                  {JSON.stringify(prior.release.extension.meta, null, 2)}
                </pre>
              </>
            )}
            <h4>{t("registry-this-release")}</h4>
            <pre>{JSON.stringify(meta, null, 2)}</pre>
          </details>
          <div>
            <Button
              onClick={() => void preview(registryBundlePath(meta.integrity))}
            >
              {t("registry-download-bundle-as-text")}
            </Button>
            {[meta.icon, ...(meta.screenshots ?? []).map((x) => x.src)].map(
              (url, i) =>
                url && (
                  <Button
                    key={i}
                    onClick={() =>
                      void preview(
                        new URL(url).pathname.split("/").slice(-2).join("/")
                      )
                    }
                  >
                    {i
                      ? t("registry-screenshot-number", { number: i })
                      : t("registry-icon")}
                  </Button>
                )
            )}
          </div>
          {status === "pending" && (
            <>
              <label>
                {t("registry-private-feedback-for-rejection")}
                <textarea
                  value={feedback.value}
                  maxLength={2000}
                  onInput={(e) => (feedback.value = e.currentTarget.value)}
                />
              </label>
              <div>
                <Button
                  tone="danger"
                  disabled={!feedback.value.trim()}
                  onClick={() => void act("reject")}
                >
                  {t("registry-reject")}
                </Button>
                <Button variant="primary" onClick={() => void act("approve")}>
                  {t("registry-approve-release")}
                </Button>
              </div>
            </>
          )}
          {status === "approved" &&
            prior?.release.releaseId !== release.releaseId && (
              <Button onClick={() => void act("restore")}>
                {t("registry-restore-this-release")}
              </Button>
            )}
        </>
      )}
      {!admin && status === "pending" && (
        <Button onClick={() => void act("withdraw")}>
          {t("registry-withdraw")}
        </Button>
      )}
    </details>
  );
}
export function RegistryPanel({
  state,
  admin = false,
}: {
  state: SeedBibleState;
  admin?: boolean;
}) {
  const { t } = useI18n();

  if (
    import.meta.env.DEV &&
    import.meta.env.VITE_LOCAL_REGISTRY === "true" &&
    canSubmit(state)
  )
    return <LocalRegistry state={state} admin={admin} />;
  const token = state.os.sessionKey.value;
  if (!token)
    return (
      <Button onClick={() => void state.login.login()}>
        {t("registry-sign-in-to-submit")}
      </Button>
    );
  return (
    <Queue
      key={state.login.userId.value + String(admin)}
      state={state}
      token={token}
      admin={admin}
    />
  );
}
// A registry-only identity. Never change the app session or studio permissions.
function LocalRegistry({
  state,
  admin,
}: {
  state: SeedBibleState;
  admin: boolean;
}) {
  const { t } = useI18n();
  const role = useSignal(admin ? "local-admin" : "local-publisher");
  return (
    <div className="sb-registry-panel">
      <label>
        {t("registry-local-identity")}
        <select
          value={role.value}
          onChange={(event) => {
            role.value = event.currentTarget.value;
          }}
        >
          <option value="local-publisher">
            {t("registry-local-publisher")}
          </option>
          <option value="local-admin">{t("registry-local-admin")}</option>
          <option value="">{t("registry-local-reader")}</option>
        </select>
      </label>
      {role.value && (
        <Queue
          key={role.value}
          state={state}
          token={role.value}
          admin={role.value === "local-admin"}
          session={role}
        />
      )}
    </div>
  );
}
function Queue({
  state,
  token,
  session = state.os.sessionKey,
  admin,
}: {
  state: SeedBibleState;
  token: string;
  session?: { peek(): string | null | undefined };
  admin: boolean;
}) {
  const { t } = useI18n();

  const queue = useSignal<ReviewQueue | null>(null);
  const busy = useSignal(false);
  const message = useSignal("");
  const send: Action = async (body, onError) => {
    if (busy.peek() || session.peek() !== token) return false;
    busy.value = true;
    message.value = "";
    try {
      const path = registryManagementPath(
        state.extensions?.registry?.baseUrl,
        location.origin
      );
      if (!path) return false;
      const result = await fetch(path, {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify(body),
      });
      if (session.peek() !== token) return false;
      if (!result.ok) {
        const payload = await result.json().catch(() => null);
        throw Error(
          (typeof payload?.error === "string" && payload.error) ||
            t("registry-refresh-and-try-again")
        );
      }
      if (body.action === "preview") {
        const file = URL.createObjectURL(await result.blob());
        const link = document.createElement("a");
        link.href = file;
        link.download = String(body.path)
          .split("/")
          .pop()!
          .replace(/\.js$/, ".txt");
        link.click();
        setTimeout(() => URL.revokeObjectURL(file), 30000);
        return true;
      }
      const data = await result.json();
      if (data.token) {
        message.value = t("registry-proof-instructions", { token: data.token });
        return true;
      }
      queue.value = data;
      if (body.action !== "review" && body.action !== "mine") {
        message.value = t("registry-saved");
        if (admin) void state.extensions.registry?.refresh();
      }
      return true;
    } catch (e) {
      const detail =
        e instanceof Error && !(e instanceof SyntaxError)
          ? e.message
          : t("registry-refresh-and-try-again");
      if (onError) onError(detail);
      else message.value = detail;
      return false;
    } finally {
      busy.value = false;
    }
  };
  const refresh = () => send({ action: admin ? "review" : "mine" });
  useEffect(() => {
    void refresh();
  }, [token]);
  const data = queue.value;
  return (
    <div className="sb-registry-panel">
      <p role="status">{message.value}</p>
      <fieldset disabled={busy.value}>
        {!admin && <Submit send={send} />}
        <div className="sb-registry-history">
          <h3>
            {admin
              ? t("registry-review-queue-and-history")
              : t("registry-submission-history")}
          </h3>
          <Button
            icon="refresh"
            loading={busy.value}
            onClick={() => void refresh()}
          >
            {t("registry-refresh")}
          </Button>
        </div>
        {data && !data.submissions.length && (
          <p>{t("registry-no-submissions-yet")}</p>
        )}
        {data?.submissions.map((item) => (
          <Entry
            key={item.key}
            item={item}
            queue={data}
            admin={admin}
            send={send}
          />
        ))}
        {admin && data && (
          <>
            <h3>{t("registry-store-placement")}</h3>
            {data.listings.map((item) => (
              <Editor
                key={item.id + data.revision}
                item={item}
                queue={data}
                send={send}
              />
            ))}
          </>
        )}
      </fieldset>
    </div>
  );
}
