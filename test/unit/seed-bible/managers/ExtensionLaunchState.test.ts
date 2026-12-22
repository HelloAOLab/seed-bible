// @vitest-environment jsdom
import {
  createLaunchStates,
  MAX_LAUNCH_STATE_LENGTH,
  readLaunchStates,
  removeParamsFromAddress,
  withoutLaunchParams,
} from "@packages/seed-bible/seed-bible/managers/ExtensionLaunchState";

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("readLaunchStates", () => {
  it("reads each launch-<id> parameter as a plain string, decoded", () => {
    const url = new URL(
      "https://seedbible.org/?launch-ext.a=%7B%22passage%22%3A%22ROM.8%22%7D&launch-https%3A%2F%2Fx.example%2F%23ext.b=two&other=1"
    );

    expect(readLaunchStates(url)).toEqual(
      new Map([
        ["ext.a", '{"passage":"ROM.8"}'],
        ["https://x.example/#ext.b", "two"],
      ])
    );
  });

  it("keeps an empty value, which is still something the link passed", () => {
    expect(
      readLaunchStates(new URL("https://seedbible.org/?launch-ext.a="))
    ).toEqual(new Map([["ext.a", ""]]));
  });

  it("ignores a parameter that names no extension", () => {
    expect(
      readLaunchStates(new URL("https://seedbible.org/?launch-=x")).size
    ).toBe(0);
  });

  it("leaves out state over the limit, with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const atLimit = "a".repeat(MAX_LAUNCH_STATE_LENGTH);
    const url = new URL(
      `https://seedbible.org/?launch-ok=${atLimit}&launch-big=${atLimit}b`
    );

    expect(readLaunchStates(url)).toEqual(new Map([["ok", atLimit]]));
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("Ignoring the launch state for extension 'big'")
    );
  });
});

describe("withoutLaunchParams", () => {
  it("removes only the named extensions' launch parameters", () => {
    expect(
      withoutLaunchParams(
        "https://seedbible.org/?launch-a=1&launch-b=2&autoinstall-a=true",
        ["a"]
      )
    ).toBe("https://seedbible.org/?launch-b=2&autoinstall-a=true");
  });

  it("is null when there's nothing to remove", () => {
    expect(withoutLaunchParams("https://seedbible.org/?x=1", ["a"])).toBeNull();
  });
});

describe("removeParamsFromAddress", () => {
  it("removes the named parameters and keeps the rest", () => {
    window.history.replaceState(
      null,
      "",
      "/?extensionSet=x&autoinstall-a=true&via=widget&book=JHN"
    );

    removeParamsFromAddress(["extensionSet", "autoinstall-a", "via"]);

    expect(window.location.search).toBe("?book=JHN");
  });

  it("leaves history alone when there's nothing to remove", () => {
    window.history.replaceState(null, "", "/?book=JHN");
    const replace = vi.fn();

    removeParamsFromAddress(["extensionSet"], replace);

    expect(replace).not.toHaveBeenCalled();
  });
});

describe("createLaunchStates", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  const open = (search: string) => {
    window.history.replaceState(null, "", `/${search}`);
    return createLaunchStates(window.location.href);
  };

  it("hands an extension its state once, and removes it from the address", () => {
    const states = open("?launch-ext.a=hello&launch-ext.b=bye");

    expect(states.take("ext.a")).toBe("hello");
    expect(states.take("ext.a")).toBeNull();
    expect(window.location.search).toBe("?launch-ext.b=bye");
  });

  it("finds state named by one of an extension's other ids", () => {
    const states = open("?launch-declared=hello");

    expect(states.take("https://x.example/#declared")).toBeNull();
    expect(states.take("https://x.example/#declared", ["declared"])).toBe(
      "hello"
    );
  });

  it("drops state with a warning that names why", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const states = open("?launch-ext.a=hello");

    states.drop("ext.a", [], "it wasn't installed.");

    expect(states.has("ext.a")).toBe(false);
    expect(window.location.search).toBe("");
    expect(warn).toHaveBeenCalledWith(
      "Dropped the launch state for extension 'ext.a': it wasn't installed."
    );
  });

  it("says nothing when dropping state an extension never had", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    open("").drop("ext.a", [], "it wasn't installed.");

    expect(warn).not.toHaveBeenCalled();
  });

  it("removes over-size state from the address straight away", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const states = open(
      `?keep=1&launch-ext.a=${"a".repeat(MAX_LAUNCH_STATE_LENGTH + 1)}`
    );

    expect(states.has("ext.a")).toBe(false);
    expect(window.location.search).toBe("?keep=1");
  });

  it("remembers that a link gave an extension state, after it's handed out", () => {
    const states = open("?launch-declared=hello");

    expect(states.wasGiven("ext.full", ["declared"])).toBe(true);
    states.take("ext.full", ["declared"]);
    expect(states.wasGiven("ext.full", ["declared"])).toBe(true);
    expect(states.wasGiven("ext.other")).toBe(false);
  });

  it("doesn't count over-size state as given", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const states = open(
      `?launch-ext.a=${"a".repeat(MAX_LAUNCH_STATE_LENGTH + 1)}`
    );

    expect(states.wasGiven("ext.a")).toBe(false);
  });

  it("drops only the waiting state a test picks, with a warning each", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const states = open("?launch-a=1&launch-b=2&launch-c=3");
    states.take("c");

    states.dropWhere((id) => id !== "b", "nothing can take it.");

    expect(states.has("a")).toBe(false);
    expect(states.has("b")).toBe(true);
    expect(window.location.search).toBe("?launch-b=2");
    expect(warn.mock.calls).toEqual([
      ["Dropped the launch state for extension 'a': nothing can take it."],
    ]);
  });

  it("has nothing to hand out without an address (server rendering)", () => {
    expect(createLaunchStates(null).take("ext.a")).toBeNull();
  });
});
