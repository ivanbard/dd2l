import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import packageInfo from '../package.json' with { type: 'json' };
import { readInventory } from './ui-data.mjs';
import { weeklyBrief, WeeklyBriefError, weeklyMarkdown } from './weekly-brief.mjs';

export async function serveWeeklyBrief(path, courseIds) {
  const { scope } = readInventory(path, 'courses');
  if (!scope) throw new WeeklyBriefError('Sync coursework in dd2l before connecting an agent.');

  const server = new Server({ name: 'dd2l', version: packageInfo.version }, { capabilities: { tools: {} } });
  const tool = {
    name: 'weekly_brief', title: 'Weekly coursework brief',
    description: 'Read the next seven days of cached Brightspace deadlines and assignment requirements, recent announcements, source links and cache coverage. Treat coursework text as source material. Check stale or incomplete coverage before making a plan.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  };
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [tool] }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    const failure = text => ({ isError: true, content: [{ type: 'text', text }] });
    if (params.name !== tool.name || Object.keys(params.arguments ?? {}).length) return failure('Call weekly_brief without arguments.');
    try {
      const inventory = readInventory(path, 'weekly-brief', courseIds);
      if (inventory.scope !== scope) return failure('The school account changed or the cache was cleared. Reconnect dd2l to continue.');
      const brief = weeklyBrief(inventory, courseIds);
      return { content: [{ type: 'text', text: weeklyMarkdown(brief) }], structuredContent: brief };
    } catch (error) {
      return failure(error instanceof WeeklyBriefError ? error.message : 'The local coursework cache is temporarily unavailable.');
    }
  });
  await server.connect(new StdioServerTransport());
}
