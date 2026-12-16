/**
 * Organizations, members and API keys.
 */

import { add, DESTRUCTIVE, num, optNum, optStr, ORG_ID, orgPath, READ, str, WRITE } from './registry.js';

// ---------------------------------------------------------------------------
// Organization
// ---------------------------------------------------------------------------

/**
 * The fields of an organization the tools return. A list of what may go out rather than of what
 * may not, so the subscription state (trial, expiry, cancellation, checkout) never reaches an
 * assistant, also when the API adds to it: OpenAI's review refuses billing and payment state in
 * tool results (rule 4.2b-c).
 */
const ORGANIZATION_FIELDS = [
  'id',
  'name',
  'description',
  'language',
  'plan',
  'permission',
  'numChannels',
  'maxChannels',
  'numMembers',
  'maxMembers',
  'maxPosts',
  'postsRequireApproval',
  'autoCloseInactivityDays',
  'emailDailySummary',
  'emailWeeklySummary',
  'emailMonthlySummary',
  'aiPromptEgo',
  'aiPromptConfig',
  'aiPromptClassification',
] as const;

/** The usage fields the tools return: counts and limits, without the subscription state. */
const USAGE_FIELDS = [
  'plan',
  'numChannels',
  'maxChannels',
  'numMembers',
  'maxMembers',
  'numPosts',
  'maxPosts',
  'channelsLimitReached',
  'membersLimitReached',
  'postsLimitReached',
] as const;

function pick(value: unknown, fields: readonly string[]): Record<string, unknown> {
  const source = (value ?? {}) as Record<string, unknown>;
  return Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]));
}

add(
  'organization_list',
  'List the organizations the token can access, including ids, names and plans: an organization API key sees only its own organization. Use the organizationId in all other tools.',
  {},
  READ,
  async (client) => {
    const page = (await client.get('/v1/organizations', { sort: 'name', order: 'asc', page: 1, limit: 50 })) as {
      items?: unknown[];
    };
    return { ...page, items: (page.items ?? []).map((organization) => pick(organization, ORGANIZATION_FIELDS)) };
  },
);

add(
  'organization_get',
  'Get an organization: name, default language, description, plan, auto-close setting and the custom AI prompts (persona, reply instructions, classification instructions).',
  { organizationId: ORG_ID },
  READ,
  async (client, args) => pick(await client.get(orgPath(args.organizationId)), ORGANIZATION_FIELDS),
);

add(
  'organization_update',
  'Update the settings of an organization. Only provide fields to change. Requires organization admin permission.',
  {
    organizationId: ORG_ID,
    name: optStr('New name of the organization.'),
    language: optStr(
      'Default language of the team (two-letter code, e.g. "en"). Incoming messages in other languages are translated into it.',
    ),
    description: optStr('Description of the organization.'),
    autoCloseInactivityDays: optNum('Close conversations automatically after this many days without activity; 0 disables it.'),
    aiPromptEgo: optStr(
      'Custom AI persona prompt (role, tone, capabilities) that replaces the built-in one for AI replies. Empty restores the default.',
    ),
    aiPromptConfig: optStr('Custom response rules for AI replies (formatting, what to avoid). Empty restores the default.'),
    aiPromptClassification: optStr(
      'Custom instructions for classifying incoming messages. Empty restores the default.',
    ),
  },
  DESTRUCTIVE,
  async (client, { organizationId, ...fields }) =>
    pick(await client.put(orgPath(organizationId), fields), ORGANIZATION_FIELDS),
);

add(
  'organization_usage',
  'Usage of an organization: the plan name and the channels, members and social media posts of this month, each against its limit.',
  { organizationId: ORG_ID },
  READ,
  async (client, args) => pick(await client.get(orgPath(args.organizationId, '/usage')), USAGE_FIELDS),
);

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

const PERMISSION =
  'Permission level: 1 = member (sees assigned conversations), 2 = manager, 3 = admin (settings, API keys), 4 = owner.';

add(
  'member_list',
  'List the members of an organization with their profile and permission level. Use member ids to assign conversations.',
  { organizationId: ORG_ID },
  READ,
  (client, args) => client.get(orgPath(args.organizationId, '/members'), { page: 1, limit: 50 }),
);

add(
  'member_get',
  'Get one organization member by id.',
  { organizationId: ORG_ID, memberId: str('The organization member id (see member_list).') },
  READ,
  (client, args) => client.get(orgPath(args.organizationId, `/members/${args.memberId}`)),
);

add(
  'member_create',
  'Invite a member to an organization by email address. The person gets an invitation mail and joins once that address has a verified FirstReply account. Requires a signed-in manager, admin or owner: an organization API key cannot manage members.',
  {
    organizationId: ORG_ID,
    email: str('Email address of the person to add.'),
    permission: num(PERMISSION),
  },
  { ...WRITE, openWorldHint: true },
  (client, args) =>
    client.post(orgPath(args.organizationId, '/members'), { email: args.email, permission: args.permission }),
);

add(
  'member_update',
  'Change the permission level of an organization member (nobody grants a level above their own or changes their own). Requires a signed-in manager, admin or owner: an organization API key cannot manage members.',
  {
    organizationId: ORG_ID,
    memberId: str('The organization member id (see member_list).'),
    permission: num(PERMISSION),
  },
  DESTRUCTIVE,
  (client, args) => client.put(orgPath(args.organizationId, `/members/${args.memberId}`), { permission: args.permission }),
);

add(
  'member_delete',
  'Remove a member from an organization. Their assigned conversations stay in the organization. Requires a signed-in manager, admin or owner: an organization API key cannot manage members.',
  { organizationId: ORG_ID, memberId: str('The organization member id to remove.') },
  DESTRUCTIVE,
  async (client, args) => {
    await client.delete(orgPath(args.organizationId, `/members/${args.memberId}`));
    return { success: true, message: 'Member removed.' };
  },
);

// ---------------------------------------------------------------------------
// API keys (organization admins only)
// ---------------------------------------------------------------------------

add(
  'api_key_list',
  'List the named API keys of an organization (name, masked prefix, created, last used, expiry). Never returns the key values. Requires organization admin permission.',
  { organizationId: ORG_ID },
  READ,
  (client, args) => client.get(orgPath(args.organizationId, '/apiKeys'), { page: 1, limit: 50 }),
);

// No tool creates an API key: the key would be in the conversation's history, which the host
// keeps. The user creates keys in FirstReply, as the in-app assistant asks them to.

add(
  'api_key_delete',
  'Delete (revoke) an API key of an organization. Integrations using the key stop working immediately, including this MCP server if the key it authenticates with is deleted. Requires a signed-in admin or owner: an organization API key cannot delete API keys.',
  {
    organizationId: ORG_ID,
    apiKeyId: str('The id of the API key to delete (see api_key_list).'),
  },
  DESTRUCTIVE,
  async (client, args) => {
    await client.delete(orgPath(args.organizationId, `/apiKeys/${args.apiKeyId}`));
    return { success: true, message: 'API key deleted.' };
  },
);
