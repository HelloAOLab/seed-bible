import { registerExtension, type SeedBibleState } from "seed-bible";
import type { BibleToolContext } from "seed-bible/managers";
import { MaterialIcon } from "seed-bible/components";
import { CommentaryPane, CommentaryPaneTitle } from "./CommentaryPane";
import {
  COMMENTARY_PANE_ID,
  createCommentaryState,
  type CommentaryState,
} from "./commentaryState";

function CommentaryIcon() {
  return <MaterialIcon>speaker_notes</MaterialIcon>;
}

/** Opens (or refreshes) the Commentary pane on the tool's reader. */
function openCommentaryPane(
  context: SeedBibleState,
  state: CommentaryState,
  toolContext: BibleToolContext
) {
  state.open(toolContext.readingState);

  context.panes.openPane({
    id: COMMENTARY_PANE_ID,
    placement: "side",
    title: () => <CommentaryPaneTitle state={state} />,
    icon: CommentaryIcon,
    component: () => <CommentaryPane state={state} />,
    onClose: () => state.reset(),
  });
}

export default function initCommentariesExtension() {
  registerExtension({
    id: "commentaries-extension",
    init: function* (context: SeedBibleState) {
      const state = createCommentaryState(context);
      const title = {
        key: "commentary",
        defaultValue: "Commentary",
        ns: "commentaries-extension",
      };

      yield context.tools.registerToolbarTool({
        id: "commentary",
        priority: 330,
        title,
        icon: CommentaryIcon,
        onSelect: (toolContext) =>
          openCommentaryPane(context, state, toolContext),
      });

      yield context.tools.registerVerseToolbarTool({
        id: "commentary-verses",
        // After Compare (250), before Share (300).
        priority: 260,
        title,
        icon: CommentaryIcon,
        isVisible: (toolContext) =>
          toolContext.readingState.selectedVerses.value.length > 0,
        onSelect: (toolContext) =>
          openCommentaryPane(context, state, toolContext),
      });

      yield () => {
        context.panes.closePane(COMMENTARY_PANE_ID);
        state.dispose();
      };
    },
  });
}
