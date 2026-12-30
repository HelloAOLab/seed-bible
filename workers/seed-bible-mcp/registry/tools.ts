import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { commands } from "./registry";
import { failure, type registryService } from "./service";

export function registerRegistryTools(
  server: McpServer,
  service: ReturnType<typeof registryService>,
  sessionKey: string
) {
  server.registerTool(
    "extensionRegistry",
    {
      description:
        "Use mine for your private submissions, proof for a hosted challenge, submit for a compiled release or withdraw for a pending submission. Files are base64 by filename. Administrators can review, approve, reject, restore or curate (listed=false unlists). Confirm changes with the user and use the exact revision and release returned by review.",
      inputSchema: { command: commands },
    },
    async ({ command }) => {
      try {
        const result = await service.execute(sessionKey, command);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (e) {
        return {
          isError: true,
          content: [{ type: "text", text: failure(e).error }],
        };
      }
    }
  );
}
