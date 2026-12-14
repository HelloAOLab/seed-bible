import type {
  Pane,
  SeedBibleState,
} from "@packages/seed-bible/seed-bible/managers";
import { signal } from "@preact/signals";
import { registerExtension } from "seed-bible";
import { deleteDatabase } from "@packages/seed-bible/seed-bible/managers/indexedDbUtils";
import {
  forgetReferenceDownloadOffer,
  offerReferenceDownload,
} from "./askToDownload";
import {
  REFERENCES_CONTENT_TYPE,
  createReferencesDiscoverProvider,
} from "./discover";
import { LEGACY_REFERENCES_DB_NAME } from "./utils";

export default function initReferencesExtension() {
  registerExtension({
    id: "ext_references",
    init: function* (context: SeedBibleState) {
      let uninstalled = false;
      let closeOffer: (() => void) | null = null;
      // The old database is where a full download used to be saved, so a
      // reader who had one is asked again rather than silently losing offline
      // cross-references. It also held chapters merely visited, so some
      // readers who never downloaded are asked a second time too.
      void deleteDatabase(LEGACY_REFERENCES_DB_NAME)
        .catch(() => false)
        .then((hadLegacyDatabase) => {
          if (uninstalled) {
            return;
          }
          if (hadLegacyDatabase) {
            forgetReferenceDownloadOffer();
          }
          closeOffer = offerReferenceDownload(context);
        });
      yield () => {
        uninstalled = true;
        closeOffer?.();
      };

      const currentOpenedPane = signal<Pane | null>(null);

      yield context.discover.registerContentType({
        id: REFERENCES_CONTENT_TYPE,
        title: {
          key: "title",
          ns: "ext_references",
          defaultValue: "References",
        },
        // A card for every verse would bury everything else in "All", so the
        // cards wait for their chip, as the People/Places/Events types do.
        hiddenByDefault: true,
        layout: "custom",
        priority: 130,
      });

      yield context.discover.registerDiscoverProvider(
        createReferencesDiscoverProvider({
          context,
          currentPane: currentOpenedPane,
        })
      );
    },
  });
}
