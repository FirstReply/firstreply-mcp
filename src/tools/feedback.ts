/**
 * Feedback about FirstReply itself, to the team that builds it.
 */

import { z } from 'zod';
import { add, optEnum, optStr, ORG_ID, orgPath, WRITE } from './registry.js';
import { SERVER_NAME, SERVER_VERSION } from '../version.js';

const CATEGORIES = ['bug', 'missing_feature', 'confusing', 'praise', 'other'] as const;

add(
  'feedback_send',
  'Tell the FirstReply team what these tools or FirstReply itself do not do well: a tool that is missing, fails, returns something unusable or forces a workaround, or a feature the user asks for and cannot get. Offer it when you run into such a limit or the user is unhappy with FirstReply, and send it only once the user agrees or asks you to pass something on; then tell the user what you sent. Describe the problem, what you tried and what you needed instead. Write it in your own words and never include customer data (names, addresses, message texts), API keys or other content of the workspace: the team sees which account sent it and answers by email if it has questions. Nothing here reaches the user\'s customers, and it is not a support ticket with a guaranteed answer.',
  {
    organizationId: ORG_ID,
    message: z
      .string()
      .min(10)
      .max(4000)
      .describe('The feedback: what happened or is missing, what you tried, and what would have helped. 10 to 4000 characters, no customer data.'),
    category: optEnum(
      CATEGORIES,
      'bug: a tool fails or answers wrongly. missing_feature: something cannot be done. confusing: a description, argument or result is unclear. praise: something works well. other (default).',
    ),
    tool: optStr('The tool the feedback is about, e.g. conversation_list. Leave out for feedback on FirstReply in general.'),
    author: optEnum(
      ['agent', 'user'],
      'Whose opinion this is: user when the user said it or asked you to send it, agent when it is your own assessment (default).',
    ),
  },
  WRITE,
  async (client, args) => {
    await client.post(orgPath(args.organizationId, '/feedback'), {
      message: args.message,
      category: args.category ?? 'other',
      tool: args.tool,
      author: args.author ?? 'agent',
      source: 'mcp',
      client: `${SERVER_NAME} ${SERVER_VERSION}`,
    });
    return {
      sent: true,
      note: 'The FirstReply team received the feedback. It may answer the account by email; there is no ticket to follow. Tell the user what you sent.',
    };
  },
);
