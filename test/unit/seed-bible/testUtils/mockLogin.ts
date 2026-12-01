import { signal } from "@preact/signals";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";

/**
 * A `LoginManager` stand-in, signed in as "user-1", whose `login` is a spy
 * that resolves without opening anything.
 */
export function createMockLogin() {
  const login = {
    userId: signal<string | null>("user-1"),
    login: vi.fn().mockResolvedValue(null),
    getUserProfile: vi.fn().mockResolvedValue({}),
  };
  return login as typeof login & LoginManager;
}
