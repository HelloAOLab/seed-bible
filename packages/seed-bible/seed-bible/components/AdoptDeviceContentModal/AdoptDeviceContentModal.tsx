import "./AdoptDeviceContentModal.css";
import { effect } from "@preact/signals";
import { useI18n } from "../../i18n/I18nManager";
import { formatList } from "../../i18n/I18nContext";
import type { ModalManager } from "../../managers/ModalManager";
import type { AdoptionChoice } from "../../managers/RecordSyncManager";
import { Button } from "../Button/Button";

/** The id every sign-in shares, so only one prompt is ever open. */
const MODAL_ID = "adopt-device-content";

export type DeviceContentKind = "highlights" | "notes" | "bookmarks";

/** The order kinds are named in, whichever sync manager asked first. */
const KIND_ORDER: readonly DeviceContentKind[] = [
  "highlights",
  "notes",
  "bookmarks",
];

/** "highlights", "highlights and notes", "highlights, notes, and bookmarks" in English. */
function contentLabel(
  kinds: ReadonlySet<DeviceContentKind>,
  t: ReturnType<typeof useI18n>["t"],
  language: string
): string {
  const labels = KIND_ORDER.filter((kind) => kinds.has(kind)).map((kind) => {
    switch (kind) {
      case "highlights":
        return t("adopt-device-content-kind-highlights", {
          defaultValue: "highlights",
        });
      case "notes":
        return t("adopt-device-content-kind-notes", { defaultValue: "notes" });
      case "bookmarks":
        return t("adopt-device-content-kind-bookmarks", {
          defaultValue: "bookmarks",
        });
    }
  });
  return formatList(labels, language);
}

export function AdoptDeviceContentModalContent(props: {
  kinds: ReadonlySet<DeviceContentKind>;
  onChoose: (choice: AdoptionChoice) => void;
}) {
  const { kinds, onChoose } = props;
  const { t, language } = useI18n();
  return (
    <div className="sb-adopt-device-content">
      <p>
        {t("adopt-device-content-message", {
          defaultValue:
            "This device is storing {{content}} that are not associated with any account. Do you want to add them to your account?",
          content: contentLabel(kinds, t, language),
        })}
      </p>
      <div className="sb-adopt-device-content-actions">
        <Button variant="secondary" onClick={() => onChoose("discard")}>
          {t("adopt-device-content-skip", { defaultValue: "Don't add" })}
        </Button>
        <Button variant="primary" onClick={() => onChoose("add")}>
          {t("adopt-device-content-add", { defaultValue: "Add to account" })}
        </Button>
      </div>
    </div>
  );
}

interface AdoptionPresentation {
  open: () => boolean;
  isOpen: () => boolean;
  onSkipped: () => void;
}

/**
 * One prompt per sign-in, shared by every sync manager that asks.
 *
 * Callers arrive independently (highlights, notes and bookmarks each run
 * their own adoption effect), so the first opens the dialog and later ones join it:
 * `openModal` upserts by id, which re-renders the body with every kind named.
 * All callers get the same answer. Closing the dialog any other way resolves
 * `keep`, so a dismissed prompt never blocks the sign-in sync pass. So does
 * never showing it: the content is asked about again when the app next opens.
 */
export function createAdoptionPrompt(
  modals: ModalManager,
  /** Shows the dialog when it may appear. The app passes `PromptsManager`. */
  present: (prompt: AdoptionPresentation) => void = (prompt) => prompt.open()
): (owner: string, kind: DeviceContentKind) => Promise<AdoptionChoice> {
  let open: {
    owner: string;
    kinds: Set<DeviceContentKind>;
    resolvers: ((choice: AdoptionChoice) => void)[];
    /** False while the dialog is still waiting for its turn. */
    shown: boolean;
  } | null = null;

  const settle = (choice: AdoptionChoice) => {
    const current = open;
    open = null;
    if (!current) {
      return;
    }
    modals.closeModal(MODAL_ID);
    for (const resolve of current.resolvers) {
      resolve(choice);
    }
  };

  const show = () => {
    const current = open;
    if (!current) {
      return false;
    }
    current.shown = true;
    modals.openModal({
      id: MODAL_ID,
      title: {
        key: "adopt-device-content-title",
        defaultValue: "Sync device content?",
      },
      content: () => (
        <AdoptDeviceContentModalContent
          kinds={current.kinds}
          onChoose={settle}
        />
      ),
    });
    return true;
  };

  const isOpen = () => modals.modals.value.some((m) => m.id === MODAL_ID);

  // The host's close button bypasses `settle`; treat that as "keep". `show`
  // sets `shown` before opening the modal and `settle` clears it before
  // closing, so this only ever fires on a close that came from the host.
  effect(() => {
    const stillOpen = isOpen();
    if (open?.shown && !stillOpen) {
      settle("keep");
    }
  });

  return (owner, kind) =>
    new Promise<AdoptionChoice>((resolve) => {
      if (open && open.owner === owner) {
        open.kinds.add(kind);
        open.resolvers.push(resolve);
        if (open.shown) {
          show();
        }
        return;
      }
      // Another account's prompt can still be up or waiting; it's moot now.
      settle("keep");
      const asked = {
        owner,
        kinds: new Set([kind]),
        resolvers: [resolve],
        shown: false,
      };
      open = asked;
      present({
        open: () => open === asked && show(),
        isOpen,
        onSkipped: () => {
          if (open === asked) {
            settle("keep");
          }
        },
      });
    });
}
