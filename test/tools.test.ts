import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { TOOL_DEFINITIONS, dispatchTool } from '../src/tools.js';
import { FirstReplyClient } from '../src/client.js';
import { isPublicAddress } from '../src/media.js';

interface Call {
  method: string;
  path: string;
  body?: unknown;
}

/** A FirstReplyClient stand-in that records calls and answers from a "METHOD path" map. */
function fakeClient(responses: Record<string, unknown> = {}): { client: FirstReplyClient; calls: Call[] } {
  const calls: Call[] = [];
  const respond = (method: string, path: string, body?: unknown): Promise<unknown> => {
    calls.push({ method, path, body });
    return Promise.resolve(responses[`${method} ${path}`] ?? {});
  };
  const client = {
    get: (path: string, query?: unknown) => respond('GET', path, query),
    post: (path: string, body?: unknown) => respond('POST', path, body),
    put: (path: string, body?: unknown) => respond('PUT', path, body),
    delete: (path: string) => respond('DELETE', path),
  } as unknown as FirstReplyClient;
  return { client, calls };
}

function jsonSchema(tool: (typeof TOOL_DEFINITIONS)[number]): {
  properties: Record<string, { description?: string }>;
  required?: string[];
} {
  return z.toJSONSchema(z.object(tool.inputSchema)) as ReturnType<typeof jsonSchema>;
}

test('tool names are unique, snake_case and resource_action shaped', () => {
  const names = TOOL_DEFINITIONS.map((tool) => tool.name);
  assert.equal(new Set(names).size, names.length, 'duplicate tool names');
  for (const name of names) {
    assert.match(name, /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/, `invalid tool name: ${name}`);
  }
  assert.ok(names.length >= 80, `expected the full tool set, got ${names.length}`);
});

test('every tool has description, title, annotations and documented arguments', () => {
  for (const tool of TOOL_DEFINITIONS) {
    assert.ok(tool.description.length > 20, `${tool.name}: description too short`);
    assert.ok(tool.title.length > 0);
    assert.equal(typeof tool.annotations.readOnlyHint, 'boolean');
    assert.equal(typeof tool.annotations.destructiveHint, 'boolean');
    for (const [property, schema] of Object.entries(jsonSchema(tool).properties)) {
      assert.ok(schema.description, `${tool.name}.${property}: missing description`);
    }
  }
});

test('org-scoped tools require organizationId', () => {
  for (const tool of TOOL_DEFINITIONS) {
    const schema = jsonSchema(tool);
    if (schema.properties.organizationId) {
      assert.ok((schema.required ?? []).includes('organizationId'), `${tool.name}: organizationId must be required`);
    }
  }
});

test('annotations follow the tool name', () => {
  for (const tool of TOOL_DEFINITIONS) {
    if (/_(list|get|search|statistics|totals|status|impact|usage|thread|messages)$/.test(tool.name) || tool.name === 'search') {
      assert.equal(tool.annotations.readOnlyHint, true, `${tool.name} should be read-only`);
    }
    // An update overwrites what was there: the directories expect it marked destructive
    if (/_(delete|update)$/.test(tool.name) || ['conversation_reply', 'message_send', 'post_reschedule'].includes(tool.name)) {
      assert.equal(tool.annotations.destructiveHint, true, `${tool.name} should be destructive`);
      assert.equal(tool.annotations.readOnlyHint, false);
    }
  }
});

test('tools that reach people or places outside the workspace are open world', () => {
  const outside = [
    'conversation_reply',
    'message_send',
    'member_create',
    'post_schedule',
    'post_reschedule',
    'post_media_upload',
    'webhook_create',
    'webhook_update',
    'webhook_test',
  ];
  for (const name of outside) {
    const tool = TOOL_DEFINITIONS.find((definition) => definition.name === name);
    assert.ok(tool, name);
    assert.equal(tool.annotations.openWorldHint, true, `${name} should be open world`);
  }
});

test('no tool creates an API key or a webhook secret, which would stay in the conversation', () => {
  const names = TOOL_DEFINITIONS.map((tool) => tool.name);
  assert.equal(names.includes('api_key_create'), false);
  assert.equal(names.includes('webhook_rotate_secret'), false);
});

test('organization tools return no subscription or billing state', async () => {
  const organization = {
    id: 'org1',
    name: 'Acme',
    plan: 'startup',
    permission: 4,
    expires: 1790000000000,
    trialEnd: 1780000000000,
    isTrial: true,
    isActive: true,
    isCancelled: false,
    isExpired: false,
    checkoutRequired: false,
    checkoutTrialEligible: true,
  };
  const billing = ['expires', 'trialEnd', 'isTrial', 'isActive', 'isCancelled', 'isExpired', 'checkoutRequired', 'checkoutTrialEligible'];
  const { client } = fakeClient({ 'GET /v1/organizations': { items: [organization], params: { count: 1 } } });
  const list = (await dispatchTool(client, 'organization_list', {})) as { items: Record<string, unknown>[] };
  assert.equal(list.items[0].id, 'org1');
  assert.equal(list.items[0].plan, 'startup');
  for (const field of billing) assert.equal(field in list.items[0], false, `organization_list returns ${field}`);

  const { client: getClient } = fakeClient({ 'GET /v1/organizations/org1': organization });
  const single = (await dispatchTool(getClient, 'organization_get', { organizationId: 'org1' })) as Record<string, unknown>;
  assert.equal(single.name, 'Acme');
  for (const field of billing) assert.equal(field in single, false, `organization_get returns ${field}`);

  const { client: usageClient } = fakeClient({
    'GET /v1/organizations/org1/usage': { plan: 'startup', isTrial: true, isCancelled: false, numChannels: 2, maxChannels: 15 },
  });
  const usage = (await dispatchTool(usageClient, 'organization_usage', { organizationId: 'org1' })) as Record<string, unknown>;
  assert.deepEqual(usage, { plan: 'startup', numChannels: 2, maxChannels: 15 });
});

test('dispatchTool returns null for unknown tools', async () => {
  const { client } = fakeClient();
  assert.equal(await dispatchTool(client, 'does_not_exist', {}), null);
});

test('missing required argument produces a helpful error', async () => {
  const { client } = fakeClient();
  await assert.rejects(dispatchTool(client, 'channel_list', {}), /Missing required argument: organizationId/);
});

test('conversation_list maps its filters onto the search request', async () => {
  const { client, calls } = fakeClient();
  await dispatchTool(client, 'conversation_list', {
    organizationId: 'org',
    status: 'open',
    channelId: 'channel-1',
    createdAfter: '2026-09-01',
    search: 'invoice is:unassigned',
    limit: 5,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/v1/organizations/org/conversations/search');
  assert.deepEqual(calls[0].body, {
    page: 1,
    limit: 5,
    status: 'open',
    channelIds: ['channel-1'],
    memberIds: undefined,
    classificationIds: undefined,
    contactId: undefined,
    language: undefined,
    spam: undefined,
    priority: -1,
    search: 'invoice is:unassigned',
    createdFrom: Date.parse('2026-09-01'),
    createdTo: undefined,
    lastUpdateFrom: undefined,
    lastUpdateTo: undefined,
  });
});

test('conversation_list rejects an unparseable date', async () => {
  const { client } = fakeClient();
  await assert.rejects(
    dispatchTool(client, 'conversation_list', { organizationId: 'org', createdAfter: 'yesterday' }),
    /Invalid date "yesterday"/,
  );
});

test('conversation_reply answers the last message and passes note, draft and translation fields', async () => {
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/conversations/c1': { lastMessageId: 'm9' },
  });
  await dispatchTool(client, 'conversation_reply', {
    organizationId: 'org',
    conversationId: 'c1',
    message: 'Hola',
    language: 'es',
    translation: 'Hello',
  });
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].path, '/v1/organizations/org/messages/m9/reply');
  assert.deepEqual(calls[1].body, {
    messagePlain: 'Hola',
    internal: undefined,
    draft: undefined,
    language: 'es',
    translation: 'Hello',
  });

  await assert.rejects(
    dispatchTool(client, 'conversation_reply', {
      organizationId: 'org',
      conversationId: 'c1',
      message: 'x',
      internal: true,
      draft: true,
    }),
    /internal and draft cannot both be true/,
  );
});

test('classification_update keeps the settings it was not asked to change', async () => {
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/classifications/cl1': {
      name: 'Billing',
      description: 'Invoices',
      color: 3,
      aiReply: true,
      aiReplyDraft: false,
      sentimentAnalysis: true,
      autoClose: false,
      defaultMemberId: 'mem-1',
      promptId: 'p1',
      templateId: 't1',
    },
  });
  await dispatchTool(client, 'classification_update', {
    organizationId: 'org',
    classificationId: 'cl1',
    name: 'Billing & payments',
    autoClose: true,
  });
  assert.equal(calls[1].method, 'PUT');
  assert.deepEqual(calls[1].body, {
    name: 'Billing & payments',
    description: 'Invoices',
    color: 3,
    aiReply: true,
    aiReplyDraft: false,
    sentimentAnalysis: true,
    autoClose: true,
    defaultMemberId: 'mem-1',
    promptId: 'p1',
    templateId: 't1',
  });
});

test('filter_update merges criteria into the saved filter', async () => {
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/filters/f1': {
      name: 'Urgent',
      color: 2,
      arrangement: 4,
      filter: { status: 'open', priority: 2, channelIds: ['i1'] },
    },
  });
  await dispatchTool(client, 'filter_update', { organizationId: 'org', filterId: 'f1', status: 'unread' });
  assert.deepEqual(calls[1].body, {
    name: 'Urgent',
    color: 2,
    arrangement: 4,
    filter: { status: 'unread', priority: 2, channelIds: ['i1'] },
  });
});

test('message_update only edits drafts and notes, and keeps HTML and text in sync', async () => {
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/messages/d1': { draft: true, outgoing: true, positive: true, opened: 0 },
    'GET /v1/organizations/org/messages/s1': { draft: false, internal: false, outgoing: true, positive: true, opened: 1 },
  });
  await dispatchTool(client, 'message_update', {
    organizationId: 'org',
    messageId: 'd1',
    message: 'Hi <you>\n\nThanks & bye',
  });
  assert.deepEqual(calls[1].body, {
    subject: undefined,
    messagePlain: 'Hi <you>\n\nThanks & bye',
    messageHtml: '<p>Hi &lt;you&gt;</p><p>Thanks &amp; bye</p>',
    language: undefined,
    translation: undefined,
  });

  await assert.rejects(
    dispatchTool(client, 'message_update', { organizationId: 'org', messageId: 's1', message: 'x' }),
    /Only drafts and internal notes can be edited/,
  );
});

test('member_update sends only the permission', async () => {
  const { client, calls } = fakeClient();
  await dispatchTool(client, 'member_update', { organizationId: 'org', memberId: 'm1', permission: 2 });
  assert.deepEqual(calls, [{ method: 'PUT', path: '/v1/organizations/org/members/m1', body: { permission: 2 } }]);
});

test('knowledge source tools never return the configuration', async () => {
  const { client } = fakeClient({
    'GET /v1/organizations/org/knowledge-sources': {
      items: [{ id: 's1', name: 'Docs', configuration: '{"token":"secret"}' }],
      count: 1,
    },
  });
  const result = await dispatchTool(client, 'knowledge_source_list', { organizationId: 'org' });
  assert.deepEqual(result, { items: [{ id: 's1', name: 'Docs' }], count: 1 });
});

const inAnHour = (): string => new Date(Date.now() + 60 * 60 * 1000).toISOString();

const scheduledPost = {
  status: 'SCHEDULED',
  content: 'Launch day',
  timezone: 'Europe/Vienna',
  scheduledAt: 1,
  targets: [
    { id: 't1', channelId: 'fb', content: null, settings: null, status: 'SCHEDULED', views: 3 },
    { id: 't2', channelId: 'ig', content: 'Launch day #new', settings: '{"type":"feed"}', status: 'SCHEDULED' },
  ],
  media: [{ id: 'm1', altText: 'Screenshot', url: 'https://storage/signed', size: 10 }],
};

test('post_list maps its filters onto the query', async () => {
  const { client, calls } = fakeClient();
  await dispatchTool(client, 'post_list', {
    organizationId: 'org',
    status: 'SCHEDULED,PENDING_APPROVAL',
    channelId: 'fb',
    from: '2026-11-01',
    order: 'asc',
    limit: 5,
  });
  assert.deepEqual(calls, [{
    method: 'GET',
    path: '/v1/organizations/org/posts',
    body: {
      status: 'SCHEDULED,PENDING_APPROVAL',
      channelId: 'fb',
      from: Date.parse('2026-11-01'),
      to: undefined,
      search: undefined,
      order: 'asc',
      page: 1,
      limit: 5,
    },
  }]);
});

test('post_create saves a draft on the given channels', async () => {
  const { client, calls } = fakeClient();
  await dispatchTool(client, 'post_create', { organizationId: 'org', content: 'Hello', channelIds: ['fb', 'ig'] });
  assert.deepEqual(calls, [{
    method: 'POST',
    path: '/v1/organizations/org/posts',
    body: { content: 'Hello', timezone: undefined, status: 'DRAFT', targets: [{ channelId: 'fb' }, { channelId: 'ig' }] },
  }]);
});

test('post_schedule creates a scheduled post, or schedules a draft keeping what stays', async () => {
  const at = inAnHour();
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/posts/p1': { ...scheduledPost, status: 'DRAFT' },
  });
  await dispatchTool(client, 'post_schedule', { organizationId: 'org', content: 'New', channelIds: ['fb'], scheduledAt: at });
  assert.deepEqual(calls[0].body, {
    content: 'New',
    timezone: undefined,
    status: 'SCHEDULED',
    scheduledAt: Date.parse(at),
    targets: [{ channelId: 'fb' }],
  });

  await dispatchTool(client, 'post_schedule', { organizationId: 'org', postId: 'p1', channelIds: ['ig', 'li'], scheduledAt: at });
  assert.equal(calls[2].method, 'PUT');
  assert.deepEqual(calls[2].body, {
    content: 'Launch day',
    timezone: 'Europe/Vienna',
    targets: [{ channelId: 'ig', content: 'Launch day #new', settings: '{"type":"feed"}' }, { channelId: 'li' }],
    media: [{ id: 'm1', altText: 'Screenshot' }],
    status: 'SCHEDULED',
    scheduledAt: Date.parse(at),
  });

  await assert.rejects(
    dispatchTool(client, 'post_schedule', { organizationId: 'org', content: 'No channel', scheduledAt: at }),
    /needs content and at least one channel/,
  );
});

test('post_reschedule resends text, channels and media with the new time', async () => {
  const at = inAnHour();
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/posts/p1': scheduledPost,
    'GET /v1/organizations/org/posts/d1': { ...scheduledPost, status: 'DRAFT' },
  });
  await dispatchTool(client, 'post_reschedule', { organizationId: 'org', postId: 'p1', scheduledAt: at });
  assert.deepEqual(calls[1], {
    method: 'PUT',
    path: '/v1/organizations/org/posts/p1',
    body: {
      content: 'Launch day',
      timezone: 'Europe/Vienna',
      targets: [
        { channelId: 'fb', content: null, settings: null },
        { channelId: 'ig', content: 'Launch day #new', settings: '{"type":"feed"}' },
      ],
      media: [{ id: 'm1', altText: 'Screenshot' }],
      status: 'SCHEDULED',
      scheduledAt: Date.parse(at),
    },
  });

  // A draft only gets a new planned time.
  await dispatchTool(client, 'post_reschedule', { organizationId: 'org', postId: 'd1', scheduledAt: at });
  assert.equal((calls[3].body as { status: string }).status, 'DRAFT');
});

test('post scheduling refuses times that would publish right away', async () => {
  const { client, calls } = fakeClient({ 'GET /v1/organizations/org/posts/p1': scheduledPost });
  const soon = new Date(Date.now() + 2 * 60 * 1000).toISOString();
  await assert.rejects(
    dispatchTool(client, 'post_reschedule', { organizationId: 'org', postId: 'p1', scheduledAt: soon }),
    /at least 10 minutes from now/,
  );
  await assert.rejects(
    dispatchTool(client, 'post_schedule', { organizationId: 'org', content: 'x', channelIds: ['fb'], scheduledAt: '2026-11-10T10:00:00' }),
    /with UTC offset/,
  );
  assert.equal(calls.length, 0);
});

test('a post waiting for approval is not rescheduled with manager rights', async () => {
  const pending = { ...scheduledPost, status: 'PENDING_APPROVAL' };
  const manager = fakeClient({
    'GET /v1/organizations/org/posts/p1': pending,
    'GET /v1/organizations/org': { permission: 4 },
  });
  await assert.rejects(
    dispatchTool(manager.client, 'post_reschedule', { organizationId: 'org', postId: 'p1', scheduledAt: inAnHour() }),
    /waiting for approval/,
  );
  await assert.rejects(
    dispatchTool(manager.client, 'post_schedule', { organizationId: 'org', postId: 'p1', scheduledAt: inAnHour() }),
    /waiting for approval/,
  );
  assert.ok(!manager.calls.some((call) => call.method === 'PUT'));

  // A member's save keeps it waiting for approval.
  const member = fakeClient({
    'GET /v1/organizations/org/posts/p1': pending,
    'GET /v1/organizations/org': { permission: 1 },
  });
  await dispatchTool(member.client, 'post_reschedule', { organizationId: 'org', postId: 'p1', scheduledAt: inAnHour() });
  assert.equal(member.calls[2].method, 'PUT');
});

test('post_write returns the AI text without saving a post', async () => {
  const { client, calls } = fakeClient({
    'POST /v1/organizations/org/posts/ai': { text: 'Short and sweet', tooLong: false },
  });
  const result = await dispatchTool(client, 'post_write', {
    organizationId: 'org',
    action: 'SHORTEN',
    text: 'A much longer launch announcement',
    platform: 'X',
    maxLength: 280,
  });
  assert.deepEqual(result, { text: 'Short and sweet', tooLong: false });
  assert.deepEqual(calls, [{
    method: 'POST',
    path: '/v1/organizations/org/posts/ai',
    body: {
      action: 'SHORTEN',
      text: 'A much longer launch announcement',
      instruction: undefined,
      platform: 'X',
      maxLength: 280,
      language: undefined,
    },
  }]);

  await assert.rejects(
    dispatchTool(client, 'post_write', { organizationId: 'org', action: 'PUBLISH', text: 'x' }),
    /action:/,
  );
  assert.equal(calls.length, 1);
});

test('post_comments pages through the comment threads of a post', async () => {
  const { client, calls } = fakeClient();
  await dispatchTool(client, 'post_comments', { organizationId: 'org', postId: 'p1', limit: 20 });
  assert.deepEqual(calls, [{
    method: 'GET',
    path: '/v1/organizations/org/posts/p1/conversations',
    body: { page: 1, limit: 20 },
  }]);
});

test('no tool publishes, approves, retries or deletes a post', () => {
  const postTools = TOOL_DEFINITIONS.filter((tool) => tool.name.startsWith('post_')).map((tool) => tool.name);
  assert.deepEqual(postTools.sort(), [
    'post_analytics',
    'post_comments',
    'post_create',
    'post_get',
    'post_list',
    'post_media_upload',
    'post_metrics',
    'post_reschedule',
    'post_schedule',
    'post_statistics',
    'post_write',
  ]);
});

test('channel_create sends the given settings of the type', async () => {
  const { client, calls } = fakeClient();
  await dispatchTool(client, 'channel_create', {
    organizationId: 'org',
    type: 'BLUESKY',
    name: 'Bluesky',
    blueskyHandle: 'example.bsky.social',
    blueskyAppPassword: 'abcd-efgh',
    publishingEnabled: true,
  });
  assert.deepEqual(calls, [{
    method: 'POST',
    path: '/v1/organizations/org/channels',
    body: {
      type: 'BLUESKY',
      name: 'Bluesky',
      blueskyHandle: 'example.bsky.social',
      blueskyAppPassword: 'abcd-efgh',
      publishingEnabled: true,
    },
  }]);

  // Accounts that sign in on the platform are not created from fields.
  await assert.rejects(dispatchTool(client, 'channel_create', { organizationId: 'org', type: 'INSTAGRAM', name: 'x' }), /type:/);
  assert.equal(calls.length, 1);
});

test('channel_connect returns the login link of a new channel or a reconnect, never the state', async () => {
  const { client, calls } = fakeClient({
    'POST /v1/organizations/org/channels/oauth/init': { authUrl: 'https://mastodon.social/oauth', state: 's1', provider: 'MASTODON' },
    'POST /v1/organizations/org/channels/c1/oauth/reconnect': { authUrl: 'https://facebook.com/dialog', state: 's2' },
  });
  const created = (await dispatchTool(client, 'channel_connect', {
    organizationId: 'org',
    platform: 'MASTODON',
    name: 'Mastodon',
    server: 'mastodon.social',
  })) as Record<string, unknown>;
  assert.equal(created.authUrl, 'https://mastodon.social/oauth');
  assert.ok(!('state' in created));
  assert.deepEqual(calls[0].body, { platform: 'MASTODON', channelName: 'Mastodon', capabilities: undefined, server: 'mastodon.social' });

  const reconnected = (await dispatchTool(client, 'channel_connect', {
    organizationId: 'org',
    channelId: 'c1',
    capabilities: ['PUBLISHING'],
  })) as Record<string, unknown>;
  assert.equal(reconnected.authUrl, 'https://facebook.com/dialog');
  assert.deepEqual(calls[1], {
    method: 'POST',
    path: '/v1/organizations/org/channels/c1/oauth/reconnect',
    body: { capabilities: ['PUBLISHING'] },
  });

  await assert.rejects(dispatchTool(client, 'channel_connect', { organizationId: 'org', platform: 'X' }), /platform and name/);
  assert.equal(calls.length, 2);
});

test('channel_update sends the stored channel back with the changes', async () => {
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/channels/c1': { id: 'c1', type: 'INSTAGRAM', name: 'Insta', instagramUserId: '42', publishingEnabled: false },
  });
  await dispatchTool(client, 'channel_update', { organizationId: 'org', channelId: 'c1', publishingEnabled: true, commentMode: 'QUESTIONS' });
  assert.deepEqual(calls[1], {
    method: 'PUT',
    path: '/v1/organizations/org/channels/c1',
    body: { id: 'c1', type: 'INSTAGRAM', name: 'Insta', instagramUserId: '42', publishingEnabled: true, commentMode: 'QUESTIONS' },
  });
});

test('no tool deletes a channel', () => {
  assert.ok(!TOOL_DEFINITIONS.some((tool) => tool.name === 'channel_delete'));
});

test('post_schedule takes targets with their own text and settings, and media', async () => {
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/posts/p1': {
      status: 'DRAFT',
      content: 'Old',
      targets: [{ channelId: 'yt', content: 'Description', settings: '{"title":"Kept"}' }],
      media: [{ id: 'm0' }],
    },
  });
  const scheduledAt = new Date(Date.now() + 3_600_000).toISOString();
  await dispatchTool(client, 'post_schedule', {
    organizationId: 'org',
    content: 'Launch',
    targets: [
      { channelId: 'yt', settings: { title: 'Launch video', madeForKids: false } },
      { channelId: 'x', content: 'Short' },
      { channelId: 'li' },
    ],
    media: [{ id: 'm1', altText: 'A rocket' }],
    scheduledAt,
  });
  const created = calls[0].body as { targets: unknown; media: unknown; status: string };
  assert.equal(created.status, 'SCHEDULED');
  assert.deepEqual(created.targets, [
    { channelId: 'yt', content: undefined, settings: '{"title":"Launch video","madeForKids":false}' },
    { channelId: 'x', content: 'Short', settings: undefined },
    { channelId: 'li', content: undefined, settings: undefined },
  ]);
  assert.deepEqual(created.media, [{ id: 'm1', altText: 'A rocket' }]);

  // An existing draft: a channel given by id alone keeps its text and settings, media is replaced when given.
  await dispatchTool(client, 'post_schedule', {
    organizationId: 'org',
    postId: 'p1',
    targets: [{ channelId: 'yt' }, { channelId: 'x', content: 'Short' }],
    scheduledAt,
  });
  const updated = calls[2].body as { targets: unknown; media: unknown };
  assert.deepEqual(updated.targets, [
    { channelId: 'yt', content: 'Description', settings: '{"title":"Kept"}' },
    { channelId: 'x', content: 'Short', settings: undefined },
  ]);
  assert.deepEqual(updated.media, [{ id: 'm0', altText: undefined }]);
});

test('post_reschedule keeps the cover image a cover', async () => {
  const at = inAnHour();
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/posts/p1': {
      ...scheduledPost,
      media: [{ id: 'v1', altText: null, cover: false }, { id: 'c1', altText: null, cover: true }],
    },
  });
  await dispatchTool(client, 'post_reschedule', { organizationId: 'org', postId: 'p1', scheduledAt: at });
  assert.deepEqual((calls[1].body as { media: unknown }).media, [
    { id: 'v1', altText: null },
    { id: 'c1', altText: null, cover: true },
  ]);
});

test('post_media_upload only fetches public https addresses', async () => {
  const { client, calls } = fakeClient();
  for (const url of ['http://example.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://[::1]/a.jpg', 'https://169.254.169.254/latest', 'https://localhost/a.jpg', 'file:///etc/passwd']) {
    await assert.rejects(dispatchTool(client, 'post_media_upload', { organizationId: 'org', url }), /public|https/, url);
  }
  assert.equal(calls.length, 0);

  for (const address of ['10.0.0.1', '172.16.5.4', '192.168.1.1', '100.64.0.1', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ['8.8.8.8', '172.32.0.1', '2a00:1450:4001::200e', '::ffff:8.8.8.8']) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

test('knowledge_retrieve posts the question with its options', async () => {
  const { client, calls } = fakeClient({
    'POST /v1/organizations/org/knowledge/retrieve': { items: [{ id: 'k1', title: 'Shipping', relevance: 3 }] },
  });
  const result = await dispatchTool(client, 'knowledge_retrieve', {
    organizationId: 'org',
    query: 'How long does shipping to Austria take?',
    language: 'en',
    rerank: false,
  });
  assert.deepEqual(calls, [
    {
      method: 'POST',
      path: '/v1/organizations/org/knowledge/retrieve',
      body: { query: 'How long does shipping to Austria take?', language: 'en', rerank: false },
    },
  ]);
  assert.deepEqual(result, { items: [{ id: 'k1', title: 'Shipping', relevance: 3 }] });
});

test('knowledge_source_create sends the settings as JSON and returns no configuration', async () => {
  const { client, calls } = fakeClient({
    'POST /v1/organizations/org/knowledge-sources': { id: 's1', name: 'Docs', configuration: '{"baseUrl":"https://example.com"}' },
  });
  const result = await dispatchTool(client, 'knowledge_source_create', {
    organizationId: 'org',
    sourceType: 'WEBSITE',
    name: 'Docs',
    configuration: { baseUrl: 'https://example.com', paths: '/docs' },
  });
  assert.deepEqual(calls, [{
    method: 'POST',
    path: '/v1/organizations/org/knowledge-sources',
    body: { sourceType: 'WEBSITE', name: 'Docs', configuration: '{"baseUrl":"https://example.com","paths":"/docs"}' },
  }]);
  assert.deepEqual(result, { id: 's1', name: 'Docs' });

  // Sources that need a sign-in are not created here
  await assert.rejects(
    dispatchTool(client, 'knowledge_source_create', { organizationId: 'org', sourceType: 'NOTION', name: 'Wiki', configuration: {} }),
    /sourceType/,
  );
});

test('knowledge_source_update puts changed settings on top of the stored ones', async () => {
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/knowledge-sources/s1': {
      id: 's1',
      configuration: '{"apiUrl":"https://example.freshdesk.com","apiKey":"enc:stored","tags":"faq"}',
    },
    'PUT /v1/organizations/org/knowledge-sources/s1': { id: 's1', name: 'Help', configuration: '{"apiKey":"enc:stored"}' },
  });
  const result = await dispatchTool(client, 'knowledge_source_update', {
    organizationId: 'org',
    sourceId: 's1',
    configuration: { tags: 'guide' },
    syncEnabled: false,
  });
  assert.deepEqual(calls[1], {
    method: 'PUT',
    path: '/v1/organizations/org/knowledge-sources/s1',
    body: {
      syncEnabled: false,
      configuration: '{"apiUrl":"https://example.freshdesk.com","apiKey":"enc:stored","tags":"guide"}',
    },
  });
  assert.deepEqual(result, { id: 's1', name: 'Help' });

  // Without settings nothing is read and the configuration stays untouched
  calls.length = 0;
  await dispatchTool(client, 'knowledge_source_update', { organizationId: 'org', sourceId: 's1', name: 'Help' });
  assert.deepEqual(calls, [{
    method: 'PUT',
    path: '/v1/organizations/org/knowledge-sources/s1',
    body: { name: 'Help', configuration: undefined },
  }]);
});

test('knowledge_source_delete deletes the source', async () => {
  const { client, calls } = fakeClient();
  await dispatchTool(client, 'knowledge_source_delete', { organizationId: 'org', sourceId: 's1' });
  assert.deepEqual(calls, [{ method: 'DELETE', path: '/v1/organizations/org/knowledge-sources/s1', body: undefined }]);
});

test('post_statistics reads the counts, optionally of one channel', async () => {
  const { client, calls } = fakeClient();
  await dispatchTool(client, 'post_statistics', { organizationId: 'org', channelId: 'ch1' });
  assert.deepEqual(calls, [{ method: 'GET', path: '/v1/organizations/org/posts/statistics', body: { channelId: 'ch1' } }]);
});

test('attachment_upload only fetches public https addresses', async () => {
  const { client, calls } = fakeClient();
  for (const url of ['http://example.com/a.pdf', 'https://127.0.0.1/a.pdf', 'https://[::1]/a.pdf', 'https://169.254.169.254/latest', 'https://localhost/a.pdf', 'file:///etc/passwd']) {
    await assert.rejects(dispatchTool(client, 'attachment_upload', { organizationId: 'org', url }), /public|https/, url);
  }
  assert.equal(calls.length, 0);
});

test('conversation_reply sends attachments as attachment_upload returned them', async () => {
  const { client, calls } = fakeClient({
    'GET /v1/organizations/org/conversations/c1': { lastMessageId: 'm9' },
  });
  const attachment = { name: 'invoice.pdf', size: 1200, mime: 'application/pdf', file: '20261112100000_ab12_invoice.pdf' };
  await dispatchTool(client, 'conversation_reply', {
    organizationId: 'org',
    conversationId: 'c1',
    message: 'Attached.',
    attachments: [attachment],
  });
  assert.deepEqual((calls[1].body as { attachments: unknown }).attachments, [attachment]);

  // A stored file is a plain name inside the organization, never a path
  await assert.rejects(
    dispatchTool(client, 'conversation_reply', {
      organizationId: 'org',
      conversationId: 'c1',
      message: 'Attached.',
      attachments: [{ ...attachment, file: '../other/file.pdf' }],
    }),
    /attachments/,
  );
  assert.equal(calls.length, 2);
});

test('postFile streams the file as multipart form data', async () => {
  const realFetch = globalThis.fetch;
  let request: { url: string; contentType: string; body: string } | undefined;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    request = {
      url,
      contentType: (init.headers as Record<string, string>)['Content-Type'],
      body: await new Response(init.body).text(),
    };
    return new Response('{"name":"a.pdf","file":"stored_a.pdf"}', { status: 200 });
  }) as typeof fetch;
  try {
    const client = new FirstReplyClient('token', 'https://api.example.com');
    const result = await client.postFile('/v1/organizations/org/attachment', {
      stream: (async function* () {
        yield Buffer.from('PDF');
        yield Buffer.from('DATA');
      })(),
      size: 7,
      contentType: 'application/pdf',
      fileName: 'a "b".pdf',
    });
    assert.deepEqual(result, { name: 'a.pdf', file: 'stored_a.pdf' });
    assert.equal(request?.url, 'https://api.example.com/v1/organizations/org/attachment');
    const boundary = /^multipart\/form-data; boundary=(.+)$/.exec(request?.contentType ?? '')?.[1];
    assert.ok(boundary);
    assert.equal(
      request?.body,
      `--${boundary}\r\nContent-Disposition: form-data; name="fileSize"\r\n\r\n7\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a _b_.pdf"\r\n` +
        `Content-Type: application/pdf\r\n\r\nPDFDATA\r\n--${boundary}--\r\n`,
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('feedback_send goes to the team with where it came from', async () => {
  const { client, calls } = fakeClient();
  const result = await dispatchTool(client, 'feedback_send', {
    organizationId: 'org',
    message: 'conversation_list cannot filter by the team of the assignee.',
    category: 'missing_feature',
    tool: 'conversation_list',
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].path, '/v1/organizations/org/feedback');
  const body = calls[0].body as Record<string, string>;
  assert.equal(body.message, 'conversation_list cannot filter by the team of the assignee.');
  assert.equal(body.category, 'missing_feature');
  assert.equal(body.tool, 'conversation_list');
  // Without a word from the user it is the assistant's own assessment
  assert.equal(body.author, 'agent');
  assert.equal(body.source, 'mcp');
  assert.match(body.client, /^firstreply-mcp \d+\.\d+\.\d+/);
  assert.equal((result as { sent: boolean }).sent, true);
});

test('feedback_send passes on what the user said and needs a real message', async () => {
  const { client, calls } = fakeClient();
  await dispatchTool(client, 'feedback_send', {
    organizationId: 'org',
    message: 'The user wants to approve posts from the assistant.',
    author: 'user',
  });
  assert.equal((calls[0].body as Record<string, string>).author, 'user');
  assert.equal((calls[0].body as Record<string, string>).category, 'other');

  calls.length = 0;
  await assert.rejects(dispatchTool(client, 'feedback_send', { organizationId: 'org', message: 'bad' }), /message/);
  await assert.rejects(
    dispatchTool(client, 'feedback_send', { organizationId: 'org', message: 'Something is off here.', category: 'rant' }),
    /category/,
  );
  assert.equal(calls.length, 0);
});

test('feedback_send changes nothing in the workspace and deletes nothing', () => {
  const tool = TOOL_DEFINITIONS.find((definition) => definition.name === 'feedback_send');
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.annotations.destructiveHint, false);
});
