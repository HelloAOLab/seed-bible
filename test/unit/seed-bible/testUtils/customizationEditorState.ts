import { signal } from "@preact/signals";
import {
  createCustomizationsManager,
  type SeedBibleCustomization,
} from "@packages/seed-bible/seed-bible/managers/CustomizationsManager";
import { createCustomizationVariantSelectionsManager } from "@packages/seed-bible/seed-bible/managers/CustomizationVariantSelectionsManager";
import { createCustomizationExtensionPreferencesManager } from "@packages/seed-bible/seed-bible/managers/CustomizationExtensionPreferencesManager";
import { createCustomDomainManager } from "@packages/seed-bible/seed-bible/managers/CustomDomainManager";
import {
  CasualOSManager,
  type StudioMember,
} from "@packages/seed-bible/seed-bible/managers/OsManager";
import { createNavigationManager } from "@packages/seed-bible/seed-bible/managers/NavigationManager";
import type { LoginManager } from "@packages/seed-bible/seed-bible/managers/LoginManager";
import type { SettingsManager } from "@packages/seed-bible/seed-bible/managers/SettingsManager";
import type { SeedBibleState } from "@packages/seed-bible/seed-bible/managers/SeedBibleStateManager";
import { createModalManager } from "@packages/seed-bible/seed-bible/managers/ModalManager";
import { createTheme } from "@packages/seed-bible/seed-bible/managers/ThemeManager";
import type { Translation } from "@packages/seed-bible/seed-bible/managers/FreeUseBibleAPI";
import type { CustomizationEditorSection } from "@packages/seed-bible/seed-bible/components/CustomizationEditPane/customizationEditorSections";
import {
  createGettingStartedManager,
  type GettingStartedManager,
} from "@packages/seed-bible/seed-bible/managers/GettingStartedManager";

/**
 * Just enough of `SeedBibleState` to render the Custom Branding editor on
 * `customization`: the real customizations manager, with only CasualOS
 * itself mocked, and the editor's section as a plain signal.
 */
export function createCustomizationEditorState(
  customization: SeedBibleCustomization,
  options: {
    section?: CustomizationEditorSection | null;
    isMobile?: boolean;
    /** Where branding domains point; the Domain screen is offered only with one. */
    customDomainTarget?: string | null;
    /** The Bible catalog the default-translation picker lists. */
    availableTranslations?: Translation[];
    /** The welcome kit and Getting started progress; none of it saved by default. */
    gettingStarted?: GettingStartedManager;
    /** Who CasualOS says is on the branding's studio, or "fail" to refuse the read. */
    studioMembers?: StudioMember[] | "fail";
  } = {}
): SeedBibleState {
  const os = CasualOSManager();
  vi.spyOn(os, "getData").mockResolvedValue({
    success: false,
    errorCode: "data_not_found",
    errorMessage: "Data not found",
  });
  vi.spyOn(os, "recordData").mockResolvedValue(undefined as never);
  vi.spyOn(os, "listStudioMembers").mockResolvedValue(
    options.studioMembers === "fail"
      ? {
          success: false,
          errorCode: "not_authorized",
          errorMessage: "Not allowed",
        }
      : { success: true, members: options.studioMembers ?? [] }
  );

  const login = {
    userId: signal("user-1"),
    authBot: signal(null),
    profile: signal(null),
    cachedProfile: signal(null),
    localConfig: signal({}),
  } as unknown as LoginManager;
  const settings = {
    settings: signal({ themeId: "light" }),
  } as unknown as SettingsManager;

  const theme = createTheme(settings);
  const customizations = createCustomizationsManager(
    os,
    login,
    theme,
    createNavigationManager({ initialHref: "http://localhost/" }),
    createCustomizationVariantSelectionsManager(os, login),
    createCustomizationExtensionPreferencesManager(os, login)
  );
  customizations.customizations.value = [customization];
  customizations.startEditing(customization.id);
  const section = signal<CustomizationEditorSection | null>(
    options.section ?? null
  );
  return {
    customizations,
    customDomains: createCustomDomainManager(
      os,
      customizations,
      options.customDomainTarget ?? null
    ),
    theme,
    bibleData: {
      availableTranslations: signal(options.availableTranslations ?? []),
    },
    extensions: { extensions: signal([]) },
    app: {
      toast: vi.fn(),
      isMobile: signal(options.isMobile ?? false),
      isMinimalEmbed: signal(false),
      siteName: signal("Seed Bible"),
    },
    modals: createModalManager(),
    customizationEditorSection: section,
    customizationEditorBack: signal(null),
    gettingStarted:
      options.gettingStarted ?? createGettingStartedManager(null, signal(null)),
    showCustomizationEditorSection: (
      next: CustomizationEditorSection | null
    ) => {
      section.value = next;
    },
  } as unknown as SeedBibleState;
}
