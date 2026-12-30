import { dropErrorNoise } from "@packages/seed-bible/seed-bible/app/errorNoise";

function exception(...messages: string[]) {
  return {
    event: "$exception",
    properties: { $exception_list: messages.map((value) => ({ value })) },
  };
}

describe("dropErrorNoise", () => {
  it.each([
    "ResizeObserver loop completed with undelivered notifications.",
    "ResizeObserver loop limit exceeded",
    "Non-Error promise rejection captured with value: Object Not Found Matching Id:3, MethodName:update, ParamCount:4",
    "No Listener: tabs:outgoing.message.ready",
  ])("drops %s", (message) => {
    expect(dropErrorNoise(exception(message))).toBeNull();
  });

  it("keeps the app's own errors", () => {
    const event = exception(
      "Cannot read properties of null (reading 'hasPrevious')"
    );
    expect(dropErrorNoise(event)).toBe(event);
  });

  it("keeps an error that only has noise as part of its cause chain", () => {
    const event = exception(
      "Couldn't lay out the reader",
      "ResizeObserver loop limit exceeded"
    );
    expect(dropErrorNoise(event)).toBe(event);
  });

  it("keeps other events, and errors with no details", () => {
    const pageview = { event: "$pageview", properties: {} };
    const bare = { event: "$exception" };
    expect(dropErrorNoise(pageview)).toBe(pageview);
    expect(dropErrorNoise(bare)).toBe(bare);
    expect(dropErrorNoise(null)).toBeNull();
  });
});
