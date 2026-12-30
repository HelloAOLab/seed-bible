// Tools for the images saved in the user's own account.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import type { GalleryPhoto } from "../../../packages/seed-bible/seed-bible/managers/userGallerySchema";
import { runStructured, runWith } from "./branding-tools";
import {
  IMAGE_ID_PATTERN,
  MAX_IMAGE_BYTES,
  PHOTO_MIME_TYPES,
  type ImageLibrary,
} from "./image-library";
import type { ImageUploadLink } from "./image-upload";
import {
  IMAGE_VIEWER_TOOL_META,
  imageViewerResultMeta,
  registerImageViewer,
} from "./image-viewer";
import { encodeBase64, ImageInputError, loadImage } from "./images";

const DEFAULT_LIMIT = 24;

/** A file as ChatGPT passes it. Its checks need all four named, and only these two required. */
const chatFile = z.object({
  download_url: z.url({ protocol: /^https?$/ }).max(8192),
  file_id: z.string(),
  mime_type: z.string().optional(),
  file_name: z.string().optional(),
});

const imageSchema = {
  image: z.string().describe("The image’s id."),
  savedAt: z.string().describe("When it was saved, as an ISO date."),
  private: z
    .boolean()
    .describe("true when only the user can open it; false when anyone can."),
  url: z
    .string()
    .nullable()
    .describe("Its public link, or null for a private image, which has none."),
};

function describeImage(photo: GalleryPhoto) {
  const isPrivate = photo.visibility === "private";
  return {
    image: photo.id,
    savedAt: new Date(photo.createdAtMs).toISOString(),
    private: isPrivate,
    url: isPrivate ? null : photo.url,
  };
}

export function registerImageTools(
  server: McpServer,
  options: {
    images: ImageLibrary;
    fetchImpl?: typeof fetch;
    /** Makes a link to the page where the user picks an image themselves. */
    createUploadLink?: () => Promise<ImageUploadLink>;
  }
) {
  const { images, createUploadLink } = options;

  registerImageViewer(server);

  server.registerTool(
    "listMyImages",
    {
      description:
        "List the images saved in the user’s own Seed Bible account, newest first: photos they saved for verse images, and covers they uploaded. They have no names or descriptions, so use viewMyImage to see what one shows. Its id works as a playlist’s or reading plan’s coverImage.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe(`How many to return. Defaults to ${DEFAULT_LIMIT}.`),
      },
      outputSchema: {
        total: z.number(),
        images: z.array(z.object(imageSchema)),
      },
      annotations: { readOnlyHint: true },
    },
    ({ limit }) =>
      runStructured(async () => {
        const all = await images.list();
        return {
          total: all.length,
          images: all.slice(0, limit ?? DEFAULT_LIMIT).map(describeImage),
        };
      })
  );

  server.registerTool(
    "viewMyImage",
    {
      description:
        "Look at one of the user’s saved images, and show it to them. A small copy is returned when there is one, which is enough to tell what it shows. Private images are personal: only open the ones the user’s request needs.",
      inputSchema: {
        image: z
          .string()
          .regex(IMAGE_ID_PATTERN)
          .describe("The image’s id, from listMyImages."),
        fullSize: z
          .boolean()
          .optional()
          .describe("true returns the image itself instead of the small copy."),
      },
      annotations: { readOnlyHint: true },
      _meta: IMAGE_VIEWER_TOOL_META,
    },
    ({ image, fullSize }) =>
      runWith(
        async () => {
          const photo = await images.get(image);
          const thumbnail = fullSize
            ? null
            : /^data:([^;]+);base64,(.+)$/s.exec(photo.thumbnail ?? "");
          if (thumbnail) {
            return { photo, mimeType: thumbnail[1]!, data: thumbnail[2]! };
          }
          const file = await images.read(photo);
          return {
            photo,
            mimeType: file.mimeType,
            data: encodeBase64(file.bytes),
          };
        },
        ({ photo, mimeType, data }) => ({
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(describeImage(photo)),
            },
            { type: "image" as const, mimeType, data },
          ],
          _meta: imageViewerResultMeta(mimeType, data),
        })
      )
  );

  server.registerTool(
    "addMyImage",
    {
      description:
        "Save an image to the user’s own Seed Bible account, from a file attached to the chat (when your app can pass one), a public URL or base64 data, so they can put a verse over it with Share as image, or use it as a cover. PNG, JPEG, WebP or GIF, up to 5 MB. It’s private: only the user can open it. The file is kept as it is, including anything a camera noted in it." +
        (createUploadLink
          ? " If you can’t pass the image, use getImageUploadLink instead."
          : ""),
      inputSchema: {
        imageFile: chatFile
          .optional()
          .describe(
            "An image the user attached to the chat. Apps that can pass files fill this in; never make one up."
          ),
        imageUrl: z
          .url({ protocol: /^https?$/ })
          .max(2048)
          .optional()
          .describe("A public link to the image."),
        imageBase64: z
          .string()
          .optional()
          .describe(
            "The image as base64 (a data: URL works too). Only for data you already have, never typed out from a picture you see."
          ),
      },
      outputSchema: imageSchema,
      // Has ChatGPT fill these in with files from the chat.
      _meta: { "openai/fileParams": ["imageFile"] },
    },
    ({ imageFile, imageUrl, imageBase64 }) =>
      runStructured(async () => {
        if (imageFile && imageUrl) {
          throw new ImageInputError(
            "Give exactly one image source: a file, a URL or the image data."
          );
        }
        const image = await loadImage(
          { url: imageFile?.download_url ?? imageUrl, base64: imageBase64 },
          {
            maxBytes: MAX_IMAGE_BYTES,
            allowedTypes: PHOTO_MIME_TYPES,
            fetchImpl: options.fetchImpl,
          }
        );
        return describeImage(await images.add(image));
      })
  );

  if (!createUploadLink) return;
  server.registerTool(
    "getImageUploadLink",
    {
      description:
        "Get a link to a page where the user picks an image from their device and saves it to their own Seed Bible account. Use it when they attached or want to add an image and you can’t pass it to addMyImage. Show them the link, and say that it works once, for 15 minutes, that they’ll need to pick the image there, and to tell you when it’s done. The image is private. Only give the link to the user: whoever opens it can add an image to their account.",
      inputSchema: {},
      outputSchema: {
        uploadUrl: z.string().describe("The link for the user to open."),
        image: z
          .string()
          .describe(
            "The id the image will have. It doesn’t exist until the user has uploaded it; viewMyImage shows whether they have."
          ),
        expiresAt: z
          .string()
          .describe("When the link stops working, as an ISO date."),
      },
      annotations: { readOnlyHint: true },
    },
    () => runStructured(async () => ({ ...(await createUploadLink()) }))
  );
}
