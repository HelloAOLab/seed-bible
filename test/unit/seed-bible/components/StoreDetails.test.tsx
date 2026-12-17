import { render, type ComponentProps } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { StoreDetails } from "@packages/seed-bible/seed-bible/components/ExtensionsPage/StoreDetails";
import { extensionReviewAddress } from "@packages/seed-bible/seed-bible/managers/ExtensionReviewsManager";
import type { RegistryCatalogEntry } from "@packages/seed-bible/seed-bible/managers/registryCatalog";

vi.mock(
  "@packages/seed-bible/seed-bible/i18n/I18nManager",
  async (original) => ({
    ...(await original<object>()),
    useI18n: () => ({
      language: "fr-CA",
      t: (key: string, opts?: { defaultValue?: string }) =>
        opts?.defaultValue ?? key,
    }),
  })
);

const id = "https://files.example.org/author/#guide";
const releaseId = "a".repeat(64);
const pin = {
  baseUrl: "https://example.org/store/",
  publisherId: "author",
  releaseId: "b".repeat(64),
};
const translations = {
  en: { title: "Approved guide", description: "Read along", screen: "Preview" },
  fr: { title: "Guide approuvé", description: "Lire", screen: "Aperçu" },
};
const release = {
  id,
  releaseId,
  publisherId: "author",
  extension: {
    url: "https://files.example.org/author/bundle.js",
    meta: {
      id,
      translations,
      version: "2",
      permissions: ["reading:position"],
      integrity: "sha384-AAAA",
      screenshots: [
        {
          src: "https://files.example.org/author/preview.png",
          caption: "screen",
        },
      ],
    },
  },
};
const available: RegistryCatalogEntry = {
  id,
  listing: {
    kind: "hosted",
    schemaVersion: 1,
    publisherId: "author",
    id,
    releaseId,
    version: "2",
    translations,
    editorial: { category: "study" },
  },
  pin: null,
  entry: null,
  installed: false,
  discoverable: true,
};

type Props = ComponentProps<typeof StoreDetails>;
let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
});
function setup() {
  const getRelease = vi
    .fn<() => Promise<typeof release | null>>()
    .mockResolvedValue(release);
  const extensions = {
    registry: { baseUrl: "https://example.org/store/", getRelease },
    sandboxPermissions: signal({}),
    describeUploader: vi.fn().mockResolvedValue(undefined),
    loadExtensionTranslations: vi.fn(),
    loadExtension: vi.fn(),
  };
  const extensionReviews = { reviews: signal({}), load: vi.fn() };
  const catalog = {
    nameOf: () => "Original",
    descriptionOf: () => "Installed description",
    listingName: () => "Guide approuvé",
    listingDescription: () => "Lire",
    localizedText: (text: typeof translations) => text.fr,
    renderSettings: () => <p>Custom settings</p>,
    installStateOf: (entry: { installed: boolean }) =>
      entry.installed ? "installed" : "none",
    installRegistry: vi.fn().mockResolvedValue(false),
    install: vi.fn(),
    uninstall: vi.fn(),
  };
  const show = async (item: RegistryCatalogEntry) => {
    await act(async () => {
      render(
        <StoreDetails
          state={{ extensions, extensionReviews } as unknown as Props["state"]}
          catalog={catalog as unknown as Props["catalog"]}
          item={item}
        />,
        root
      );
    });
  };
  return { show, extensions, extensionReviews, catalog, getRelease };
}
async function click(text: string) {
  const button = Array.from(root.querySelectorAll("button")).find((el) =>
    el.textContent?.includes(text)
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

it("previews the approved release, media and permissions without running code", async () => {
  const { show, extensions, extensionReviews, catalog, getRelease } = setup();
  await show(available);
  expect(getRelease).toHaveBeenCalledWith(id, releaseId);
  expect(document.activeElement).toBe(root.querySelector("h1"));
  expect(root.textContent).toContain("Guide approuvé");
  expect(
    root.querySelector(".sb-extension-screenshot")?.getAttribute("aria-label")
  ).toBe("Aperçu");
  expect(root.querySelector(".sb-extension-consent-card")).toBeTruthy();
  expect(extensionReviews.load).toHaveBeenCalledWith(
    extensionReviewAddress(id, releaseId)
  );
  expect(extensions.loadExtension).not.toHaveBeenCalled();
  expect(extensions.loadExtensionTranslations).not.toHaveBeenCalled();
  expect(catalog.installRegistry).not.toHaveBeenCalled();
  await click("Install");
  expect(catalog.installRegistry).toHaveBeenCalledWith(id, releaseId);
});

it.each(["direct", "update"])(
  "keeps %s management separate from the proposed store release",
  async (kind) => {
    const { show, getRelease, catalog } = setup();
    const direct = kind === "direct";
    await show({
      ...available,
      installed: true,
      pin: direct ? null : pin,
      entry: {
        id,
        installed: true,
        registryReleaseId: direct ? undefined : pin.releaseId,
        extensionSet: null,
        registration: null,
        pendingInstallation: false,
        extension: {
          url: release.extension.url,
          meta: { id, version: "1", translations },
        },
      },
    });
    expect(getRelease).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Original");
    await click(direct ? "store-view-release" : "store-view-update");
    expect(root.textContent).toContain("Guide approuvé");
    expect(root.textContent).not.toContain("Original");
    expect(catalog.installRegistry).not.toHaveBeenCalled();
    await click(direct ? "store-switch-release" : "store-install-update");
    expect(catalog.installRegistry).toHaveBeenCalledWith(id, releaseId);
    expect(root.textContent).toContain("store-release-not-installed");
    await click("store-manage-installed");
    const tabs = root.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs[0]?.tabIndex).toBe(0);
    expect(tabs[1]?.tabIndex).toBe(-1);
    act(() => {
      tabs[0]!.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
      );
    });
    expect(document.activeElement).toBe(tabs[1]);
    expect(root.textContent).toContain("Custom settings");
    await click("Uninstall");
    expect(catalog.uninstall).toHaveBeenCalledWith(id);
  }
);

it("keeps an unlisted, offline pin removable", async () => {
  const { show, getRelease, catalog } = setup();
  getRelease.mockResolvedValue(null);
  await show({
    ...available,
    listing: null,
    installed: true,
    pin,
    discoverable: false,
  });
  expect(getRelease).toHaveBeenCalledWith(id, pin.releaseId);
  expect(document.activeElement?.textContent).toBe("store-release-unavailable");
  expect(root.textContent).not.toContain("Guide approuvé");
  expect(root.querySelector(".sb-extension-info-install")).toBeNull();
  await click("Uninstall");
  expect(catalog.uninstall).toHaveBeenCalledWith(id);
});

it("withholds install until a matching snapshot is available", async () => {
  const { show, getRelease, catalog } = setup();
  getRelease.mockResolvedValueOnce({ ...release, publisherId: "someone else" });
  await show(available);
  expect(root.querySelector(".sb-extension-info-install")).toBeNull();
  await click("try-again");
  await click("Install");
  expect(catalog.installRegistry).toHaveBeenCalledWith(id, releaseId);
});

it("shows declared permissions for a downloaded pin without a running sandbox", async () => {
  const { show } = setup();
  await show({
    ...available,
    installed: true,
    pin: { ...pin, releaseId },
    listing: null,
    discoverable: false,
  });
  expect(root.querySelector(".sb-extension-consent-card")).toBeTruthy();
  expect(root.querySelector(".sb-extension-info-install")).toBeNull();
});

it("identifies an unlisted developer install link as direct", async () => {
  const { show, catalog } = setup();
  await show({
    ...available,
    listing: null,
    discoverable: false,
    entry: {
      id,
      installed: false,
      extensionSet: null,
      registration: null,
      pendingInstallation: false,
      extension: {
        url: release.extension.url,
        meta: { id, version: "1", translations },
      },
    },
  });
  expect(root.textContent).toContain("store-origin-direct");
  await click("Install");
  expect(catalog.install).toHaveBeenCalledWith(id);
  expect(catalog.installRegistry).not.toHaveBeenCalled();
});

it("does not fetch a saved pin from a different catalog or offer an unrelated replacement", async () => {
  const { show, getRelease, catalog } = setup();
  await show({
    ...available,
    pin: { ...pin, baseUrl: "https://previous.example.org/", releaseId },
    installed: true,
  });
  expect(getRelease).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain("Guide approuvé");
  expect(root.textContent).toContain("store-release-unavailable");
  expect(root.textContent).not.toContain("extension-info-built-in");
  expect(root.querySelector(".sb-extension-info-install")).toBeNull();
  await click("Uninstall");
  expect(catalog.uninstall).toHaveBeenCalledWith(id);
});
