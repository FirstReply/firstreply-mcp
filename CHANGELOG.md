# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `knowledge_retrieve` finds the knowledge that answers a question the way
  FirstReply finds it for its own replies: semantic and keyword search, ranked
  by how well each page answers it, with the text of the matching pages. It
  takes context texts, the asker's language, a `limit` (default 6, at most 10)
  and `rerank: false` for the faster search order.
- The HTTP endpoint serves OpenAI's domain verification token at
  `/.well-known/openai-apps-challenge` (`OPENAI_APPS_CHALLENGE`, 404 without it).

### Changed

- Every update tool and `post_reschedule` are marked destructive, since they
  overwrite what was there. `conversation_reply`, `message_send`,
  `member_create`, `post_schedule`, `post_reschedule`, `webhook_create` and
  `webhook_update` are marked open world: they reach people or places outside
  the workspace.
- `organization_list`, `organization_get`, `organization_update` and
  `organization_usage` return no subscription state (trial, expiry,
  cancellation, checkout) any more, as the ChatGPT directory asks.
- A feature outside the plan (402) names the plans page
  `https://firstreply.ai/pricing` instead of asking to upgrade.
- The tools of the HTTP endpoint declare their OAuth sign-in in
  `_meta.securitySchemes`, and the protected resource metadata names the
  scopes `openid`, `profile` and `email`: ChatGPT reads the verified address
  from the API's new UserInfo endpoint for the domain restrictions of
  Enterprise workspaces.
- `feedback_send` is offered to the user and sent once they agree, no longer
  on the assistant's own judgment: the message goes out with their account.
- The webhook tools name the events `conversation.close`,
  `conversation.reopen` and `member.update`, which FirstReply now sends.
- `knowledge_update` says that synced entries are read only; FirstReply now
  refuses to change them, as the web app does.
- `channel_create` and `channel_update` take `emailSmtpHost` for mail servers
  whose SMTP host differs from the IMAP host, and no longer offer `emailSsl`,
  which never did anything: the port decides the encryption.

### Removed

- `api_key_create` and `webhook_rotate_secret`: their results held a secret,
  which stayed in the conversation's history. Keys are created and webhook
  secrets rotated in FirstReply.

## [0.4.0] - 2026-12-07

### Added

- Post tools take a cover image for the post's video (`cover` on a media item)
  and a first comment per channel (setting `firstComment` for Facebook,
  Instagram, LinkedIn and YouTube). Rescheduling or changing a post keeps the
  cover a cover. The post card shows the cover, a posted first comment and a
  channel's warning.

- `feedback_send` tells the FirstReply team what is missing, broken or
  confusing in the tools or in FirstReply. An assistant can send it on its own
  judgment or pass on what the user says; the team gets it by email with the
  account that sent it.
- The hosted server publishes an MCP Server Card at
  `/.well-known/mcp/server-card.json` (name, version, endpoint, sign-in).
- `knowledge_source_create` (website and helpdesk sources),
  `knowledge_source_update` and `knowledge_source_delete`.
- `post_statistics`: how many posts are in each state and when the next
  scheduled one goes out.
- `attachment_upload` uploads a file from a public https address, and
  `conversation_reply` takes the result in `attachments`.
- Sign-in with a FirstReply account (OAuth 2.1) on the hosted server, next to
  API keys: a request without a token gets a 401 that points to
  `/.well-known/oauth-protected-resource`, and an expired access token gets
  `invalid_token` so the host refreshes it. This is what Claude's and
  ChatGPT's connectors need.
- Widgets (MCP Apps) for hosts that render them: `ConversationList`,
  `ReplyDraft` (edit, send or store the draft), `PostCard`, `PostAnalytics`
  and `ResultCard`. The tools linked to them return `structuredContent` next
  to the unchanged JSON text.
- The landing page describes the sign-in and has setup tabs for Claude and
  ChatGPT.
- The HTTP server answers a browser's `GET /` with a landing page
  (`public/index.html`): what the server does, example prompts and the setup
  per client. MCP clients still get the 405 for `GET`.

## [0.3.0] - 2026-11-11

### Changed

- Inboxes are now called channels, as in the API: the tools `inbox_list`,
  `inbox_get`, `inbox_statistics`, `inbox_refresh` and `inbox_test` are
  `channel_list`, `channel_get`, `channel_statistics`, `channel_refresh` and
  `channel_test`, and every `inboxId` / `inboxIds` argument and field is
  `channelId` / `channelIds`. The webhook events `inbox.*` are `channel.*`.

### Added

- Hosted server at `https://mcp.firstreply.ai/` (Dockerfile and Cloud Run
  service definition).
- Channel setup: `channel_create` (email, website chat, Bluesky, Telegram, App
  Store, Google Play), `channel_connect` (the login link for accounts that
  sign in on the platform, also to reconnect a channel or grant publishing),
  `channel_update` (name, active, publishing, comment handling, settings and
  credentials), `channel_playstore_service_account` and
  `channel_tiktok_creator_info`. There is deliberately no tool to delete a
  channel.
- `post_create` and `post_schedule` take `targets` (a channel with its own
  text and platform settings) and `media`; `post_media_upload` uploads an
  image or video from a public https address.
- Social post tools: `post_list`, `post_get`, `post_metrics`, `post_create`
  (draft), `post_schedule`, `post_reschedule` and `post_analytics`. There
  is deliberately no tool to publish right away, approve, retry or delete a
  post. Scheduled times must be at least 10 minutes ahead, and a post waiting
  for approval is not rescheduled with manager rights, which would approve it.
- Webhook events `post.create`, `post.update` (also when a post is
  published or fails) and `post.delete` in the webhook tool descriptions.
- `channel_list` mentions `publishingEnabled`, the channels posts can target.
- `post_write`: writes a post from an instruction with the knowledge base,
  or shortens or rewrites a text, for a platform and within a character limit.
  It returns the text and saves nothing.
- `post_comments`: the comment threads on a post, as conversations. There is
  no tool to moderate a comment or answer it privately.

## [0.2.0] - 2026-10-20

### Added

- Hosted server at `https://mcp.firstreply.ai/` (Dockerfile and Cloud Run
  service definition).
- Channel setup: `channel_create` (email, website chat, Bluesky, Telegram, App
  Store, Google Play), `channel_connect` (the login link for accounts that
  sign in on the platform, also to reconnect a channel or grant publishing),
  `channel_update` (name, active, publishing, comment handling, settings and
  credentials), `channel_playstore_service_account` and
  `channel_tiktok_creator_info`. There is deliberately no tool to delete a
  channel.
- `post_create` and `post_schedule` take `targets` (a channel with its own
  text and platform settings) and `media`; `post_media_upload` uploads an
  image or video from a public https address.
- Organization tools: `organization_get`, `organization_update`,
  `organization_usage`, `member_get`, `member_create`, `member_update`,
  `member_delete`.
- Inbox tools: `inbox_get`, `inbox_statistics`, `inbox_refresh`, `inbox_test`.
- Conversation tools: `conversation_thread`, `conversation_read`,
  `conversation_spam`, `conversation_delete`, `conversation_stats_by_member`,
  `conversation_metrics`.
- Message tools: `message_get`, `message_update`, `message_send`,
  `message_delete`.
- Contact tools: `contact_list`, `contact_get`, `contact_create`,
  `contact_update`, `contact_delete`, `contact_field_list`.
- Classification tools: `classification_list`, `classification_get`,
  `classification_create`, `classification_update`, `classification_delete`,
  `classification_impact`, `classification_statistics`.
- Knowledge tools: `knowledge_search`, `knowledge_get`, `knowledge_create`,
  `knowledge_update`, `knowledge_delete`, `knowledge_source_list`,
  `knowledge_source_get`, `knowledge_source_sync`, `knowledge_source_status`.
  Knowledge source configurations (credentials) are stripped from results.
- AI tools: `ai_prompt`, `ai_translate`, `ai_test`.
- Global `search` across conversations, contacts, knowledge and messages.
- Template, prompt, webhook and saved filter tools (list, get, create, update,
  delete; `webhook_test`, `webhook_rotate_secret`).

### Changed

- Built on the v2 MCP TypeScript SDK (`@modelcontextprotocol/server` and
  `@modelcontextprotocol/node`) and speaks protocol `2026-07-28` as well as
  the `2025-*` revisions, over stdio (`serveStdio`) and HTTP
  (`createMcpHandler`, stateless for 2025-era clients). The HTTP server allows
  the `Mcp-Method` and `Mcp-Name` headers in CORS preflights. Requires
  Node.js 20 or higher.
- `conversation_list` gained the contact, classification, language, spam and
  date range filters, documents the search operators and lets the API rank
  search results by relevance.
- `conversation_update` can also change subject, language, contact and the
  spam flag.
- `conversation_reply` can store an internal note or a draft instead of
  sending, and carries the `language` / `translation` fields of a translated
  reply.
- `conversation_messages` accepts a search text.
- `inbox_list` lists all supported channels, including App Store and website
  chat.
- Tool arguments are declared as zod schemas and validated by the SDK; the
  server uses `McpServer.registerTool` instead of the deprecated low-level
  `Server` API. Tool modules live under `src/tools/`.
- The server version is read from `package.json`.
- `member_update` sends only the new permission and `message_update` only the
  changed fields: the API keeps the values of fields left out of these
  updates, so the tools no longer send the current flags back.
- `organization_list` and the README say that an organization API key only
  reaches its own organization (the API refuses other organizations with 403).
- The webhook event list includes the `contact_field.*`,
  `conversation_filter.*` and `knowledge_source.*` events.

### Fixed

- `bin`, `main` and the start scripts pointed at `dist/index.js` while the
  build emits `dist/src/index.js`, so `npx @firstreply/mcp` could not start.

## [0.1.0] - 2026-07-19

### Added

- Hosted server at `https://mcp.firstreply.ai/` (Dockerfile and Cloud Run
  service definition).
- Channel setup: `channel_create` (email, website chat, Bluesky, Telegram, App
  Store, Google Play), `channel_connect` (the login link for accounts that
  sign in on the platform, also to reconnect a channel or grant publishing),
  `channel_update` (name, active, publishing, comment handling, settings and
  credentials), `channel_playstore_service_account` and
  `channel_tiktok_creator_info`. There is deliberately no tool to delete a
  channel.
- `post_create` and `post_schedule` take `targets` (a channel with its own
  text and platform settings) and `media`; `post_media_upload` uploads an
  image or video from a public https address.
- Initial release: MCP server (stdio and streamable-HTTP transports) exposing
  FirstReply customer support operations as tools.
- Organization tools: `organization_list`, `inbox_list`, `member_list`.
- API key management tools: `api_key_list`, `api_key_create` (shown-once
  plaintext), `api_key_delete`.
- Conversation tools: `conversation_list`, `conversation_get`,
  `conversation_messages`, `conversation_reply`, `conversation_close`,
  `conversation_update`, `conversation_stats`, `conversation_totals`.
- AI tools: `ai_draft_reply`.
