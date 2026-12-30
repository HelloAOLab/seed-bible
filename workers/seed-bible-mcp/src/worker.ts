import type { Images } from "../registry/cloudflare";
import { registryClient, type RegistryNamespace } from "../registry/writer";
export { RegistryWriter } from "../registry/writer";
import { prefix } from "../registry/service";
// Cloudflare Workers entrypoint.
import { handleRequest } from "./handler";

export interface Env {
  REGISTRY_WRITER?: RegistryNamespace;
  REGISTRY_IMAGES?: Images;
  REGISTRY_SERVICE_USER?: string;
  REGISTRY_KEY_ID?: string;
  REGISTRY_SIGNING_KEY?: string;
  REGISTRY_AUDIENCE?: string;

  /** Optional override for the Free Use Bible API base URL. */
  BIBLE_API_BASE?: string;
  /**
   * Secret that seals Seed Bible sign-ins (set with `wrangler secret put
   * AUTH_SECRET`). Without it, the account endpoint (/account/mcp) is off.
   */
  AUTH_SECRET?: string;
  /** Optional override for Seed Bible's accounts and records server. */
  SEED_BIBLE_RECORDS_ENDPOINT?: string;
  /**
   * The web origin sent to the records server, which only answers origins
   * it allows. Defaults to https://seedbible.org
   */
  SEED_BIBLE_ORIGIN?: string;
  /**
   * Seed Bible's content import service (the seed-bible-content-import
   * worker). With it, big link imports and YouTube playlists run there,
   * and publishing goes through its single writer.
   */
  CONTENT_IMPORT_URL?: string;
  /**
   * The host name Custom Branding domains point their CNAME record at, the
   * same as the app server's CUSTOM_DOMAIN_TARGET. Without it, the domain
   * tools can't add a domain.
   */
  CUSTOM_DOMAIN_TARGET?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const registry = registryClient(env);
    if (new URL(request.url).pathname.startsWith(prefix))
      return registry
        ? registry.handle(request)
        : new Response("Registry disabled", { status: 404 });
    return handleRequest(request, {
      registry,
      apiBase: env.BIBLE_API_BASE,
      authSecret: env.AUTH_SECRET,
      recordsEndpoint: env.SEED_BIBLE_RECORDS_ENDPOINT,
      seedBibleOrigin: env.SEED_BIBLE_ORIGIN,
      contentImportUrl: env.CONTENT_IMPORT_URL,
      customDomainTarget: env.CUSTOM_DOMAIN_TARGET,
    });
  },
};
