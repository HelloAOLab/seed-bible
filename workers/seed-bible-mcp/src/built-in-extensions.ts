// The extensions built into the Seed Bible app, as its Customize panel lists
// them. The app finds these at build time (script/lib/vite-plugin-extensions.ts);
// this worker isn't built by Vite, and every extension.json together is several
// MB of translations, so the English names are copied here instead.
// built-in-extensions.test.ts fails when this drifts from packages/.

import type { ExtensionSettingDefinition } from "../../../packages/seed-bible/seed-bible/managers/extensionSettingConstraints";

/** A setting an extension declares, with its English label. */
export type DescribedSetting = ExtensionSettingDefinition & {
  title: string;
  description?: string;
};

export interface BuiltInExtension {
  id: string;
  name: string;
  description: string;
  /** The settings it declares, by key; absent when it has none. */
  settings?: Readonly<Record<string, DescribedSetting>>;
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
    settings: {
      greeting: {
        type: "string",
        default: "Hello, World",
        title: "Greeting",
        description: "The greeting shown by this extension's example tool.",
      },
      greetingSize: {
        type: "number",
        default: 1.5,
        title: "Greeting size",
        description:
          "How large the greeting is, in rem. 1 is normal text size, and decimals like 1.25 work.",
      },
      subtitle: {
        type: "string",
        title: "Subtitle",
        description:
          "Optional line shown under the greeting. This setting declares no default, so nothing shows until you set one.",
      },
      showBanner: {
        type: "boolean",
        default: true,
        title: "Show banner",
        description: "Whether to show the example banner.",
      },
      repeatCount: {
        type: "number",
        default: 1,
        minimum: 1,
        maximum: 10,
        multipleOf: 1,
        title: "Repeat count",
        description:
          "How many times to repeat the greeting. A whole number from 1 to 10.",
      },
      tone: {
        type: "string",
        default: "warm",
        enum: ["plain", "warm", "bold"],
        title: "Tone",
        description: "How the greeting is styled.",
      },
      exampleClientId: {
        type: "string",
        sensitive: "exampleService",
        title: "Example client ID",
        description: "Sent in the body of requests to the example service.",
      },
      exampleApiKey: {
        type: "string",
        sensitive: "exampleService",
        title: "Example API key",
        description: "Sent as a bearer token to the example service.",
      },
    },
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
    settings: {
      chatEnabled: {
        type: "boolean",
        default: true,
        title: "Chat",
        description:
          "Offer the Apologist agent in chats. Turn this off to remove it from the list of chat agents.",
      },
      discoverEnabled: {
        type: "boolean",
        default: false,
        title: "Discover content",
        description:
          "Show articles, videos and other content from your Apologist team in the Discover pane for the chapter you're reading. Needs a Team ID.",
      },
      name: {
        type: "string",
        title: "Agent name",
        description:
          'The name shown for the Apologist agent in chats. Leave blank to use "Apologist". A name in the link (apologistName) takes priority.',
      },
      iconUrl: {
        type: "string",
        title: "Agent icon",
        description:
          "The web address (starting with https://) of a square image to show for the Apologist agent in chats. Leave blank to use the Apologist icon. An icon in the link (apologistIconUrl) takes priority.",
      },
      model: {
        type: "string",
        title: "AI model",
        description:
          "The AI model the agent uses, e.g. openai/gpt/5-mini. Leave blank to use the agent's own model. A model in the link (apologistModel) takes priority.",
      },
      teamId: {
        type: "number",
        minimum: 1,
        multipleOf: 1,
        title: "Team ID",
        description:
          "The ID of the Apologist team whose articles, videos and other content should appear in the Discover pane. A team ID in the link (apologistTeamID) takes priority.",
      },
      contentAuthor: {
        type: "string",
        title: "Content author",
        description:
          "The name to group your team's content under in the Discover pane. Leave blank to group it by the website each item comes from.",
      },
      apiKey: {
        type: "string",
        sensitive: "apologist",
        title: "API key",
        description:
          "The API key for your Apologist agent. It's sent in the x-api-key header to the agent's host.",
      },
    },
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
    settings: {
      showTransliteration: {
        type: "boolean",
        default: true,
        title: "Show transliteration",
        description:
          "Show how each word sounds, in English letters, under it in the Interlinear view.",
      },
      showGloss: {
        type: "boolean",
        default: true,
        title: "Show gloss",
        description:
          "Show each word's English meaning under it in the Interlinear view.",
      },
      showStrongs: {
        type: "boolean",
        default: true,
        title: "Show Strong's numbers",
        description:
          "Show each word's Strong's number under it in the Interlinear view.",
      },
      showParsing: {
        type: "boolean",
        default: true,
        title: "Show parsing",
        description:
          "Show each word's grammar code under it in the Interlinear view.",
      },
    },
  },
];
