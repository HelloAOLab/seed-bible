import { signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { TutorialPrompt } from "@packages/seed-bible/seed-bible/components/TutorialPrompt/TutorialPrompt";
import { createContentImportClient } from "@packages/seed-bible/seed-bible/managers/customContent/importClient";
import { createShowcaseManager } from "@packages/seed-bible/seed-bible/managers/ShowcaseManager";
import type { TutorialManager } from "@packages/seed-bible/seed-bible/managers/TutorialManager";

vi.mock("@packages/seed-bible/seed-bible/i18n/I18nManager", async () => {
  const { mockI18nManager } = await import("../testUtils/mockI18n");
  return mockI18nManager();
});

const STUDIO = "studio-grace";
const BRANDING = "customization_grace";
const LOCATOR = `${STUDIO}.${BRANDING}`;
const TOKEN = "tok_123";
const SAMPLE = {
  ministry: "Grace Fellowship",
  brandingId: BRANDING,
  customizationLocator: LOCATOR,
};

/** Only the members `TutorialPrompt` reads. */
function createFakeTutorial() {
  const promptVisible = signal(true);
  const acceptPrompt = vi.fn(() => {
    promptVisible.value = false;
  });
  const dismissPrompt = vi.fn(() => {
    promptVisible.value = false;
  });
  const tutorial = {
    promptVisible,
    acceptPrompt,
    dismissPrompt,
  } as unknown as TutorialManager;
  return { tutorial, acceptPrompt, dismissPrompt };
}

/** The import worker's answer to reading the sample's showcase. */
const showcaseRead = () =>
  Response.json({
    token: TOKEN,
    studioId: STUDIO,
    brandingId: BRANDING,
    preparedFor: "Grace Fellowship",
    note: null,
    contact: null,
    passage: null,
    playlist: null,
    claimed: false,
    createdAt: 1,
    updatedAt: 1,
  });

/**
 * Opens the sample's showcase page in this browser, as a visitor would. The
 * server usually reads the showcase and embeds that read in the page, so the
 * browser starts from `initialSeed` instead of asking the worker.
 */
async function visitShowcase(
  answer: (path: string) => Response = showcaseRead,
  initialSeed?: unknown
) {
  const manager = createShowcaseManager({
    token: TOKEN,
    brandingId: () => BRANDING,
    service: createContentImportClient("https://import.test", async (input) =>
      answer(new URL(String(input)).pathname)
    ),
    getData: async () => ({ success: false }),
    initialSeed,
  });
  await manager.initialLoadPromise;
  return manager;
}

describe("TutorialPrompt", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
    localStorage.clear();
  });

  const tourButton = () =>
    [...container.querySelectorAll<HTMLElement>("a, button")].find((el) =>
      el.textContent?.includes("Take the tour")
    )!;

  it("offers Seed Bible's tour outside a sample", () => {
    const { tutorial, acceptPrompt } = createFakeTutorial();
    act(() => render(<TutorialPrompt tutorial={tutorial} />, container));

    expect(container.textContent).toContain(
      "Welcome to Seed Bible. Would you like a tutorial?"
    );
    act(() => tourButton().click());
    expect(acceptPrompt).toHaveBeenCalledTimes(1);
  });

  it("welcomes a sample's visitor to their Bible and names the ministry", () => {
    const { tutorial } = createFakeTutorial();
    act(() =>
      render(<TutorialPrompt tutorial={tutorial} sample={SAMPLE} />, container)
    );

    expect(container.querySelector("h3")?.textContent).toBe(
      "Welcome to your Bible. Would you like a tutorial?"
    );
    expect(container.querySelector("p")?.textContent).toBe(
      "This is a sample prepared for Grace Fellowship by AO Lab"
    );
    expect(container.textContent).toContain("No, thanks");
  });

  it("takes a sample's tour to the showcase this browser has seen", async () => {
    await visitShowcase();
    const { tutorial, acceptPrompt, dismissPrompt } = createFakeTutorial();
    act(() =>
      render(<TutorialPrompt tutorial={tutorial} sample={SAMPLE} />, container)
    );

    const link = tourButton();
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe(
      `/?customization=${LOCATOR}&showcase=${TOKEN}`
    );

    // The offer is settled so it isn't made again on the way back.
    link.addEventListener("click", (event) => event.preventDefault());
    act(() => link.click());
    expect(dismissPrompt).toHaveBeenCalledTimes(1);
    expect(acceptPrompt).not.toHaveBeenCalled();
  });

  it("takes the tour to a showcase whose page started from the server's read", async () => {
    const seed = await (await showcaseRead()).json();
    await visitShowcase(
      () => {
        throw new Error("The page shouldn't ask the worker again.");
      },
      {
        token: TOKEN,
        status: "ready",
        showcase: seed,
        playlist: null,
        contactPicture: null,
      }
    );
    const { tutorial } = createFakeTutorial();
    act(() =>
      render(<TutorialPrompt tutorial={tutorial} sample={SAMPLE} />, container)
    );

    expect(tourButton().getAttribute("href")).toBe(
      `/?customization=${LOCATOR}&showcase=${TOKEN}`
    );
  });

  it("starts the usual tour in a sample whose showcase this browser hasn't seen", () => {
    const { tutorial, acceptPrompt } = createFakeTutorial();
    act(() =>
      render(<TutorialPrompt tutorial={tutorial} sample={SAMPLE} />, container)
    );

    const button = tourButton();
    expect(button.tagName).toBe("BUTTON");
    act(() => button.click());
    expect(acceptPrompt).toHaveBeenCalledTimes(1);
  });

  it("doesn't send anyone to a showcase that was turned down", async () => {
    const manager = await visitShowcase((path) =>
      path.endsWith("/remove") ? Response.json({}) : showcaseRead()
    );
    expect(await manager.remove()).toBe(true);

    const { tutorial } = createFakeTutorial();
    act(() =>
      render(<TutorialPrompt tutorial={tutorial} sample={SAMPLE} />, container)
    );
    expect(tourButton().tagName).toBe("BUTTON");
  });
});
