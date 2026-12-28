import {
  handleRegistrationFailure,
  registerSwErrorsPlugin,
} from "../../../../script/lib/vite-plugin-register-sw-errors";

// What vite-plugin-pwa generates for a build.
const GENERATED =
  "if('serviceWorker' in navigator) {window.addEventListener('load', () => {navigator.serviceWorker.register('/sw.js', { scope: '/' })})}";

function run(script: string, register: () => Promise<unknown>) {
  const warn = vi.fn();
  let onLoad = () => {};
  new Function("navigator", "window", "console", script)(
    { serviceWorker: { register } },
    { addEventListener: (_: string, fn: () => void) => (onLoad = fn) },
    { warn }
  );
  onLoad();
  return warn;
}

describe("handleRegistrationFailure", () => {
  it("warns instead of leaving a refused registration unhandled", async () => {
    const refusal = new Error("Rejected");
    const register = vi.fn().mockRejectedValue(refusal);

    const warn = run(handleRegistrationFailure(GENERATED), register);
    await new Promise((resolve) => setImmediate(resolve));

    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
    expect(warn).toHaveBeenCalledWith(expect.any(String), refusal);
  });

  it("fails the build if the generated script changes shape", () => {
    expect(() => handleRegistrationFailure("register()")).toThrow(
      /no longer registers/
    );
  });
});

describe("registerSwErrorsPlugin", () => {
  it("fails the build if the generated script is missing", () => {
    const { handler } = registerSwErrorsPlugin().generateBundle as {
      handler: (options: unknown, bundle: Record<string, unknown>) => void;
    };
    expect(() => handler({}, {})).toThrow(/no registerSW\.js/);
  });
});
