import * as z from "zod/v4";

// Shared by the broker and SDK test host. Keep validation out of the
// extension bundle, which sends requests to the host over the channel.
export const titleSchema = z.union([
  z.string().min(1).max(120),
  z.object({
    key: z.string().min(1).max(200),
    defaultValue: z.string().max(120),
  }),
]);

export const embedOptionsSchema = z.object({
  url: z.string(),
  title: titleSchema,
  placement: z.enum(["side", "floating", "fullscreen"]).optional(),
  size: z
    .object({
      width: z.number().min(120).max(4000),
      height: z.number().min(80).max(4000),
    })
    .optional(),
});
