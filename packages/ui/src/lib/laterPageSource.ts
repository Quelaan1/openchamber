import { z } from 'zod';

import type { ToolPart } from '@/lib/opencode/model';
import { OPENCHAMBER_RENDER_TOOL } from '@/lib/opencode/renderedPage';
import { runtimeFetch } from '@/lib/runtime-fetch';

const sourceSchema = z.object({
  messageId: z.string().min(1),
  title: z.string(),
  field: z.enum(['html', 'ui']),
  content: z.string(),
});

type LaterPageSource = z.infer<typeof sourceSchema>;

const laterPagePart = (sessionID: string, callID: string, { messageId, title, field, content }: LaterPageSource): ToolPart => ({
  id: `overview:${callID}`,
  sessionID,
  messageID: messageId,
  type: 'tool',
  tool: OPENCHAMBER_RENDER_TOOL,
  callID,
  state: {
    status: 'completed',
    input: { [field]: content, title, answerLater: true },
    output: '',
    metadata: { openchamber: { ok: true } },
    time: { start: 0, end: 0 },
  },
});

export const loadLaterPagePart = async (sessionID: string, callID: string, directory: string, signal: AbortSignal): Promise<ToolPart> => {
  const response = await runtimeFetch('/api/openchamber/render/later', { directory, query: { sessionId: sessionID, callId: callID }, signal });
  if (!response.ok) throw new Error(`The question failed to load (${response.status})`);
  return laterPagePart(sessionID, callID, sourceSchema.parse(await response.json()));
};
