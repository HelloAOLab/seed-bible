// The extensions built into the Seed Bible app, as its Customize panel lists
// them. The app finds these at build time (script/lib/vite-plugin-extensions.ts);
// this worker isn't built by Vite, and every extension.json together is several
// MB of translations, so the English names are copied here instead.
// built-in-extensions.test.ts fails when this drifts from packages/.

export interface BuiltInExtension {
  id: string;
  name: string;
  description: string;
}

export const BUILT_IN_EXTENSIONS: readonly BuiltInExtension[] = [
  {
    id: "bible-stack",
    name: "Bible Stack",
    description:
      "Interactive 3D visualization of the Bible as a physical stack of testaments, sections, and books that you can explode into an expanded view, select and navigate piece by piece, and highlight — with a guided tour on first visit.",
  },
  {
    id: "compare-extension",
    name: "Compare",
    description:
      "Compare the verses you select against the same verses in any other translation.",
  },
  {
    id: "default-content-extension",
    name: "Seed Bible Default Content",
    description: "Discover content selected by the Seed Bible authors.",
  },
  {
    id: "example-extension",
    name: "Example Extension",
    description: "An example extension for the Seed Bible Refresh project.",
  },
  {
    id: "ext_AI_Transcript_UI",
    name: "AI Transcript",
    description:
      "An extension for the Seed Bible that generates AI-powered transcripts.",
  },
  {
    id: "ext_Apologist",
    name: "Apologist",
    description:
      "Be curious. Be humble. Learn boldly. This is AI for seekers of spiritual truth",
  },
  {
    id: "ext_audioReader",
    name: "Audio Reader",
    description:
      "Adds a play button to the reader toolbar that streams the narrated audio for the current chapter.",
  },
  {
    id: "ext_Bonfire",
    name: "Bonfire",
    description: "Bonfire AI Agent",
  },
  {
    id: "ext_references",
    name: "References",
    description: "An extension that shows references in bible verses.",
  },
  {
    id: "ext_twitchPub",
    name: "Twitch Host Extension",
    description:
      "An extension for the Seed Bible to integrate with Twitch Host.",
  },
  {
    id: "ext_twitchSub",
    name: "Twitch User Extension",
    description:
      "An extension for the Seed Bible to integrate with Twitch User.",
  },
  {
    id: "find-the-verse-extension",
    name: "Find the Verse",
    description:
      "A guessing game where you find a secret verse by narrowing down book, chapter, and verse. Saved games stay on your account.",
  },
  {
    id: "house-of-the-lord",
    name: "House of the Lord",
    description:
      "Interactive 3D experiences of things the Bible describes, tied to the verses that mention them.",
  },
  {
    id: "mcp-extension",
    name: "MCP Servers",
    description:
      "Connect remote MCP (Model Context Protocol) servers so AI chat participants can use their tools.",
  },
  {
    id: "scripture-map",
    name: "Scripture Map",
    description:
      "Interactive 2D grid of biblical books organized by testament and section, with clickable chapter selection, color-coded reading history heatmaps, multi-user presence indicators, zoom controls, and timeline-based filtering.",
  },
  {
    id: "theographic-extension",
    name: "Theographic Data",
    description:
      "See the people, places and events each chapter mentions, from the Theographic Bible Metadata dataset.",
  },
  {
    id: "word-study-extension",
    name: "Word Study",
    description:
      "See the original Hebrew and Greek words behind the verses you select, with Strong's numbers, grammar and lexicon definitions.",
  },
];
