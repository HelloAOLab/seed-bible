import type { Env } from "../src/worker";
import { workerRuntime } from "./cloudflare";
import { records } from "./records";
import { createRegistry } from "./registry";
import { prefix, registryService } from "./service";
import { RegistryError, type Storage } from "./storage";

interface Stub {
  fetch(request: Request): Promise<Response>;
}
export interface RegistryNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): Stub;
}

// Cache only the short-lived service credentials and client for this
// environment. Never retain a request, user token or Durable Object stub.
const clients = new WeakMap<Env, ReturnType<typeof records>>();
function service(env: Env, bootstrap?: Stub) {
  const origin = env.SEED_BIBLE_ORIGIN ?? "https://seedbible.org";
  const auth =
    clients.get(env) ??
    records({
      RECORDS_ENDPOINT: env.SEED_BIBLE_RECORDS_ENDPOINT,
      RECORDS_ORIGIN: origin,
      REGISTRY_SERVICE_USER: env.REGISTRY_SERVICE_USER,
      REGISTRY_KEY_ID: env.REGISTRY_KEY_ID,
      REGISTRY_SIGNING_KEY: env.REGISTRY_SIGNING_KEY,
      REGISTRY_AUDIENCE: env.REGISTRY_AUDIENCE,
    });
  clients.set(env, auth);
  if (!env.REGISTRY_IMAGES) throw Error("Missing image binding");
  const base = origin + prefix;
  // Public GETs can run in parallel. Only the writer may initialize a new
  // registry, including the very first anonymous catalog request.
  const store: Storage = bootstrap
    ? {
        async read(key) {
          const entry = await auth.storage.read(key);
          if (entry || key !== "index.json") return entry;
          const response = await bootstrap.fetch(
            new Request(base + "catalog.json")
          );
          await response.body?.cancel();
          if (!response.ok) throw Error("Registry initialization failed");
          return auth.storage.read(key);
        },
        async write() {
          throw Error("Read-only registry");
        },
      }
    : auth.storage;
  return registryService(
    origin,
    createRegistry(
      base,
      store,
      auth.journal,
      workerRuntime(env.REGISTRY_IMAGES)
    ),
    auth.identify
  );
}

// Like LibraryWriter, serialize the full read/check/write across network
// awaits. The object stores no registry data or caller session between jobs.
export class RegistryWriter {
  private tail = Promise.resolve();
  private readonly handler;
  constructor(_state: unknown, env: Env) {
    this.handler = service(env);
  }
  fetch(request: Request): Promise<Response> {
    const job = this.tail.then(() => this.handler.handle(request));
    this.tail = job.then(
      () => {},
      () => {}
    );
    return job;
  }
}

export function registryClient(env: Env) {
  const namespace = env.REGISTRY_WRITER;
  if (!namespace || !env.REGISTRY_IMAGES || !env.REGISTRY_SERVICE_USER)
    return undefined;
  const origin = env.SEED_BIBLE_ORIGIN ?? "https://seedbible.org";
  const writer = () =>
    namespace.get(namespace.idFromName(env.REGISTRY_SERVICE_USER!));
  return {
    handle(request: Request) {
      const stub = writer();
      return request.method === "GET"
        ? service(env, stub).handle(request)
        : stub.fetch(request);
    },
    async execute(key: string, command: unknown) {
      const response = await writer().fetch(
        new Request(origin + prefix + "manage", {
          method: "POST",
          headers: {
            origin,
            authorization: "Bearer " + key,
            "content-type": "application/json",
          },
          body: JSON.stringify(command),
        })
      );
      const result = await response.json();
      if (!response.ok)
        throw new RegistryError(
          response.status,
          result.error ?? "Registry unavailable"
        );
      return result;
    },
  };
}
