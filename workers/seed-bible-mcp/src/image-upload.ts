// The page where people pick a photo for their account. Most chat apps can't
// hand an attached file to a tool, so the assistant gives the user a link to
// this page instead.
//
// The link carries the user's session, sealed as sign-in tokens are (see
// sealed.ts), so there's nothing to store. All it can do is add one private
// image: the image's id is chosen when the link is made, and a link whose
// image exists is refused.
import escapeHtml from "escape-html";
import { GalleryPhotoSchema } from "../../../packages/seed-bible/seed-bible/managers/userGallerySchema";
import { BrandingEditError } from "./branding";
import { BrandingService, SeedBibleError } from "./branding-service";
import {
  ImageLibrary,
  MAX_IMAGE_BYTES,
  PHOTO_MIME_TYPES,
} from "./image-library";
import { checkImage, ImageInputError, readLimited } from "./images";
import type { AccountSession, OAuthOptions } from "./oauth";
import { page } from "./pages";
import { seal, unseal } from "./sealed";
import { RecordsClient } from "./seed-bible-records";

export const IMAGE_UPLOAD_PATH = "/account/upload";

const LINK_TTL = 15 * 60 * 1000;
/** Room for the form around the image, and its small copy. */
const FORM_OVERHEAD_BYTES = 256 * 1024;

interface UploadLinkData {
  userId: string;
  sessionKey: string;
  /** The id the image will have, without its "photo_". */
  uuid: string;
  /** Names the account on the page. */
  account: string | null;
}

export interface ImageUploadLink {
  uploadUrl: string;
  /** The id the image will have once it's uploaded. */
  image: string;
  expiresAt: string;
}

/** Enough of an email for its owner to know it, and no one else. */
function maskEmail(email: string): string {
  return email.replace(/^(.)[^@]*(?=@)/, "$1•••");
}

export async function createImageUploadLink(
  origin: string,
  session: Pick<AccountSession, "userId" | "sessionKey">,
  options: OAuthOptions,
  email: string | null
): Promise<ImageUploadLink> {
  const now = options.now?.() ?? Date.now();
  const data: UploadLinkData = {
    userId: session.userId,
    sessionKey: session.sessionKey,
    uuid: crypto.randomUUID(),
    account: email && maskEmail(email),
  };
  const url = new URL(IMAGE_UPLOAD_PATH, origin);
  url.searchParams.set(
    "link",
    await seal(options.secret, "upload", data, LINK_TTL, now)
  );
  return {
    uploadUrl: url.toString(),
    image: `photo_${data.uuid}`,
    expiresAt: new Date(now + LINK_TTL).toISOString(),
  };
}

/** Serves the upload page. Null for any other path. */
export async function handleImageUpload(
  request: Request,
  options: OAuthOptions
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== IMAGE_UPLOAD_PATH) return null;
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const link = await unseal<UploadLinkData>(
    options.secret,
    "upload",
    url.searchParams.get("link"),
    options.now?.()
  );
  if (!link) {
    return page(
      "This link has expired",
      "<p>Upload links work for 15 minutes. Go back to your chat and ask for a new one.</p>",
      { status: 400 }
    );
  }
  if (request.method === "GET") return uploadPage(link);

  try {
    const { bytes, thumbnail } = await readUpload(request);
    const image = checkImage(bytes, {
      maxBytes: MAX_IMAGE_BYTES,
      allowedTypes: PHOTO_MIME_TYPES,
    });
    const library = new ImageLibrary(
      new BrandingService({
        client: new RecordsClient(
          options.recordsEndpoint,
          link.sessionKey,
          options.fetchImpl,
          options.seedBibleOrigin
        ),
        userId: link.userId,
        now: options.now,
      }),
      options.fetchImpl
    );
    if (await library.has(`photo_${link.uuid}`)) {
      return page(
        "This link was already used",
        "<p>An image was saved with it. To add another, go back to your chat and ask for a new link.</p>",
        { status: 409 }
      );
    }
    await library.add(image, { uuid: link.uuid, thumbnail });
  } catch (err) {
    if (
      err instanceof ImageInputError ||
      err instanceof SeedBibleError ||
      err instanceof BrandingEditError
    ) {
      return uploadPage(link, err.message);
    }
    console.error("Image upload failed:", err);
    return uploadPage(link, "Something went wrong. Try again.");
  }
  return page(
    "Image saved",
    "<p>It’s private: only you can open it. You can close this page and go back to your chat.</p>"
  );
}

async function readUpload(
  request: Request
): Promise<{ bytes: Uint8Array<ArrayBuffer>; thumbnail?: string }> {
  // Cut off while it arrives, so a huge upload is never held in memory.
  const body = await readLimited(
    new Response(request.body, { headers: request.headers }),
    MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES,
    "image"
  );
  let file: unknown;
  let thumbnail: unknown;
  try {
    const form = await new Response(body, {
      headers: { "Content-Type": request.headers.get("Content-Type") ?? "" },
    }).formData();
    file = form.get("image");
    thumbnail = form.get("thumbnail");
  } catch {
    throw new ImageInputError("The upload couldn’t be read. Try again.");
  }
  if (!(file instanceof Blob) || file.size === 0) {
    throw new ImageInputError("Choose an image first.");
  }
  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    // Undefined unless it's one the app could show.
    thumbnail: GalleryPhotoSchema.shape.thumbnail.parse(thumbnail),
  };
}

/**
 * Redraws the photo before it's sent, as the app does: a phone's photo is
 * often over the limit, and this leaves out what the camera noted in it, such
 * as where it was taken. One the browser can't open is sent as it is, for the
 * server to judge.
 */
const UPLOAD_SCRIPT = `
const form = document.querySelector("form");
const input = form.querySelector("input[type=file]");
const thumbnail = form.querySelector("input[name=thumbnail]");
const button = form.querySelector("button");
const label = button.textContent;
function draw(photo, longestSide) {
  const scale = Math.min(1, longestSide / Math.max(photo.width, photo.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(photo.width * scale));
  canvas.height = Math.max(1, Math.round(photo.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  return canvas;
}
async function redraw(file) {
  const photo = await createImageBitmap(file, { imageOrientation: "from-image" });
  const canvas = draw(photo, 2560);
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.9));
  if (!blob) throw new Error("The photo couldn't be redrawn.");
  // The small copy the app keeps with a photo, so a list of them loads fast.
  thumbnail.value = draw(canvas, 360).toDataURL("image/jpeg", 0.7);
  return new File([blob], "photo.jpg", { type: "image/jpeg" });
}
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = "Saving…";
  try {
    const files = new DataTransfer();
    files.items.add(await redraw(input.files[0]));
    input.files = files.files;
  } catch (error) {
    console.warn(error);
  }
  form.submit();
});
// The browser's Back button can bring the page back as it was left.
addEventListener("pageshow", () => {
  button.disabled = false;
  button.textContent = label;
});
`;

function uploadPage(link: UploadLinkData, errorMessage?: string): Response {
  const account = link.account
    ? `the Seed Bible account <strong>${escapeHtml(link.account)}</strong>`
    : "the Seed Bible account that asked for this link";
  // With no action, the form goes back to this address, link included.
  return page(
    "Add an image",
    `<p class="lead">It will be saved to ${account}, and only that account can open it.</p>
<p class="muted">Don’t continue if that isn’t your account, or you didn’t ask for this link.</p>
<form method="post" enctype="multipart/form-data">
  <input type="hidden" name="thumbnail">
  <label for="image">Image</label>
  <input id="image" name="image" type="file" accept="${PHOTO_MIME_TYPES.join(",")}" required${errorMessage ? ' aria-describedby="error" aria-invalid="true"' : ""}>
  ${errorMessage ? `<p class="error" id="error" role="alert">${escapeHtml(errorMessage)}</p>` : ""}
  <div class="actions"><button type="submit">Save image</button></div>
</form>`,
    { status: errorMessage ? 400 : 200, script: UPLOAD_SCRIPT }
  );
}
