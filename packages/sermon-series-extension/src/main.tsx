import { defineExtension } from "seed-bible/extensions";
import { SeriesBuilder } from "./SeriesBuilder";

export default defineExtension({
  main: async (sb) => {
    const title = { key: "tool-title", defaultValue: sb.i18n.t("tool-title") };
    await sb.tools.registerToolbarTool({
      id: "sermon-series",
      title,
      icon: { material: "event_note" },
      priority: 300,
      onSelect: () =>
        void sb.panes.open({
          // One builder at a time: selecting the tool again shows the same pane.
          id: "builder",
          view: "builder",
          placement: "side",
          title,
        }),
    });
  },

  views: {
    builder: ({ sb }) => <SeriesBuilder sb={sb} />,
  },
});
