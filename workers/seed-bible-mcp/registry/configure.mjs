import { argv } from "node:process";
// Generate a deployment-only config beside wrangler.toml so relative imports
// stay valid. Omit the registry bindings for environments without a bucket.
import { readFileSync, writeFileSync } from "node:fs";
const [environment, bucket] = argv.slice(2);
if (
  !["alpha", "production"].includes(environment) ||
  !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket ?? "")
)
  throw Error("Expected an environment and a private R2 bucket name");
writeFileSync(
  new URL("../wrangler.registry.toml", import.meta.url),
  readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8") +
    `
[[env.${environment}.r2_buckets]]
binding = "REGISTRY_BUCKET"
bucket_name = "${bucket}"

[env.${environment}.images]
binding = "REGISTRY_IMAGES"
`
);
