import { argv } from "node:process";
import { readFileSync, writeFileSync } from "node:fs";
import { URL } from "node:url";
import sharp from "sharp";

const environment = argv[2];
if (!environment || !["alpha", "production"].includes(environment))
  throw Error("Expected alpha or production");
// Include the initial artwork in the worker bundle. The registry writer
// archives it as private File Records when it creates the first index.
const root = new URL(
  "../../../packages/seed-bible/seed-bible/registry/",
  import.meta.url
);
const artwork = {};
for (const listing of JSON.parse(
  readFileSync(new URL("builtins.json", root), "utf8")
)) {
  const name = listing.editorial.feature?.artwork;
  if (name) {
    const svg = readFileSync(new URL("artwork/" + name, root));
    artwork[name] = (await sharp(svg).resize(720).png().toBuffer()).toString(
      "base64"
    );
  }
}
writeFileSync(
  new URL("../wrangler.registry.toml", import.meta.url),
  readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8") +
    `
[[env.${environment}.durable_objects.bindings]]
name = "REGISTRY_WRITER"
class_name = "RegistryWriter"

[[env.${environment}.migrations]]
tag = "registry-v1"
new_sqlite_classes = ["RegistryWriter"]

[env.${environment}.images]
binding = "REGISTRY_IMAGES"

[env.${environment}.define]
REGISTRY_ARTWORK = '${JSON.stringify(artwork)}'
`
);
