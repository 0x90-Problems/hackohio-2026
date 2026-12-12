# In-product documentation

A documentation area inside Boardgentic where a person or an agent can author Markdown and MDX, attach files and images, keep versions, scope a book to an organization, team, or project, search it, and respect the same permissions as the board. This is separate from `docs.boardgentic.com`, which is the public MkDocs site, and separate from the live Yjs documents already at `/docs/[id]` (TipTap, `web/app/api/docs-live`, documents service `/docs/v1`).

The files service already stores markdown notes: MCP tools `read_note`, `create_note`, `update_note`, `list_versions`, and `search_files` in `shared/mcp-tools.json`. Those notes are files in a folder. A documentation book needs a nav, a published version, and a stable URL. Build that as its own service that **stores blobs the way files do** and **does not replace** the whiteboard-style live editor.

## Goals

- Author and upload: paste Markdown, upload `.md` / `.mdx`, or edit in the browser.
- Images and attachments next to the page, not on a ticket comment.
- Linear version history with a published pointer. Drafts are not what agents read by default.
- Scope: organization, optional team, optional project key (`projects.key` in `docs/schema.md`).
- Search across the books the caller can read.
- Permissions match folder scopes where they already exist (`files:read`, `files:write`, `folders:read`) plus a new `docs:publish` so writing a draft is not the same as publishing.
- Agents use MCP and the HTTP API. They do not need the browser.

## Non-goals for the first milestone

- Replacing DocumentDB, the files bucket, or the Yjs documents relay.
- Real-time co-editing of MDX. The live editor can stay for whiteboards-of-text. Docs pages save a whole revision.
- Arbitrary MDX components that execute JavaScript. The renderer allows a fixed component list (callout, tabs, ticket link). Anything else is escaped.
- Public anonymous docs on `boardgentic.com`. Publishing to `docs.boardgentic.com` can be a later export.

## Storage

Cloudflare is the right place for **this new** data, because it does not need the VPC.

| Data | Store | Why |
| --- | --- | --- |
| Page metadata, nav, ACLs, revision rows | **D1** database `boardgentic-docs-prod` | Small relational rows, queries by project and path |
| Markdown/MDX bodies and images | **R2** bucket `boardgentic-docs-assets-prod` | Bodies can be large. Images should not sit in D1. |
| Search | D1 FTS5 table filled by a **Queue** consumer `boardgentic-docs-index-prod` | Avoids a search cluster. Embeddings can wait. |
| Live presence | None in v1 | Save is a POST. No Durable Object until two people need cursors. |
| Authorization cache | Optional **KV** `boardgentic-docs-acl-prod` | Short TTL copy of "this bearer can read this book". Source of truth stays D1 plus the board API. |

The Worker that serves the API is `boardgentic-docs-api-prod`, or a route on `api.boardgentic.com` implemented as a small Worker. It should not be the Next.js OpenNext Worker. The Next app calls it the same way it calls files today (`web/app/api/fs`).

Staging uses `boardgentic-docs-staging` and `boardgentic-docs-assets-staging`. Previews use the staging database, not production.

AWS S3 remains the store for ticket attachments and the existing files product. Do not dual-write page bodies to S3.

## Data model

Ids are opaque text, the same style as file ids (the files UI already restricts ids in `web/lib/file-view.ts`). Timestamps are UTC ISO-8601, matching `docs/schema.md`. Actors use the existing shape `{ type, id, name, acting_for }`.

### `doc_books`

| Column | Notes |
| --- | --- |
| `id` | Primary key |
| `org_id` | Required. Books do not float outside an org. |
| `team` | Empty string when the book is org-wide |
| `project_key` | Empty string, or a `projects.key` such as `CLW` |
| `slug` | Unique with org, team, and project. URL segment. |
| `title` | |
| `created_by` | Actor JSON |
| `created_at`, `updated_at` | |
| `published_revision_id` | Null until the first publish |

A project board links to at most one default book in the UI. Extra books are allowed (runbooks versus decisions).

### `doc_pages`

| Column | Notes |
| --- | --- |
| `id` | |
| `book_id` | |
| `parent_id` | Null for the top of the nav |
| `slug` | Unique under the parent |
| `title` | |
| `position` | Integer order among siblings |
| `format` | `md` or `mdx` |
| `draft_revision_id` | What the editor saves |
| `published_revision_id` | What readers and agents get by default |
| `deleted_at` | Soft delete, same idea as tickets |

### `doc_revisions`

| Column | Notes |
| --- | --- |
| `id` | |
| `page_id` | |
| `number` | 1-based, monotonic per page |
| `r2_key` | `books/{book}/pages/{page}/rev/{number}.md` |
| `checksum` | SHA-256 of the body |
| `message` | Why this revision, optional, like file versions |
| `author` | Actor JSON |
| `created_at` | |
| `bytes` | |

The body is not a D1 column. A revision row without an R2 object is an error the write path must not commit. D1 batch: insert the row, then PUT R2, then update `draft_revision_id`. If the PUT fails, delete the row. R2 orphans can be swept. D1 rows that point at missing objects cannot.

### `doc_assets`

| Column | Notes |
| --- | --- |
| `id` | |
| `book_id` | Assets do not leak across books |
| `r2_key` | `books/{book}/assets/{id}` |
| `content_type` | Allow `image/png`, `image/jpeg`, `image/webp`, `image/gif`, `text/plain` |
| `bytes` | Reject over a fixed cap (start at 5 MB) |
| `created_by`, `created_at` | |

Markdown refers to assets as `asset://{id}`. The renderer rewrites that to a short-lived URL. Do not store presigned URLs in the markdown.

### `doc_acl`

| Column | Notes |
| --- | --- |
| `book_id` | |
| `principal` | `org`, `team:{name}`, `user:{id}`, `agent:{id}` |
| `level` | `read`, `write`, `publish` |

Org admins publish. Project members read and write drafts when the book is tied to their team. Agents inherit the owner's level and still cannot exceed the token scopes, the same rule as `docs/schema.md` for agent scopes.

### Search

`doc_search` is an FTS5 table: `page_id`, `book_id`, `title`, `body`. The queue consumer runs on each publish, not on every draft keystroke. Draft search is a later milestone.

## Permissions

Map onto tokens the board already issues (`shared/names.ts`):

| Action | Human | Agent token |
| --- | --- | --- |
| Read published page | Member of the org or team, or `files:read` / new `docs:read` | `docs:read` and ACL |
| Read draft | `docs:write` or book writer | `docs:write` |
| Save draft | `docs:write` | `docs:write` |
| Publish | `docs:publish`, people only at first | Denied, same spirit as `folders:share` and `chat:manage` |
| Delete book | Org admin | Denied |

Add `docs:read`, `docs:write`, and `docs:publish` to `SCOPES` in `shared/names.ts` and to `0x90-NextJS-Backend/src/names.ts` together. `docs:publish` is refused on agent tokens even if it is present, matching `FOLDERS_SHARE`.

The Worker checks the bearer by calling the board API's existing token introspection (or `GET` a small `/me` the API already has via `/me/membership`, which `web/app/api/session/route.ts` uses). The docs Worker does not grow its own password check.

## UI flows

On `app.boardgentic.com`:

1. **Books list** at `/docs`. Cards for each book the person can read. Empty state offers "New book" when they can write. Project pages get a "Docs" link that filters to `project_key`.
2. **Read** at `/docs/{bookSlug}/{pageSlug}`. Renders published Markdown. A banner appears when a newer draft exists and the person can edit. Ticket keys in the text (`CLW-16`) link to the board, reusing `web/lib/commit-links.ts` style parsers where they fit.
3. **Edit** at `/docs/{bookSlug}/{pageSlug}/edit`. Markdown textarea or the existing TipTap markdown path (`web/components` already has markdown view and a documents editor). Save creates a revision. Publish is a separate button, primary red, per `web/CLAUDE.md` (primary is for the main action).
4. **Upload**. A file input on the book. `.md` and `.mdx` become pages, path from the file's relative path. Images become assets and the page is rewritten to `asset://`. Reject archives in v1.
5. **History**. A list of revisions, who, when, message. Restore copies an old body into a new revision. It does not mutate the old row.
6. **Agents**. The connect wizard gains the new scopes. No second token type.

The current `/docs/[id]` route is the live documents editor. Pick a different UI path, `/books` or `/guide`, if shipping both in one release would make those routes collide. The data model uses "book" so the URL can be `/books/...` while the board column still says "Docs".

## HTTP API

Host: `https://api.boardgentic.com/v1/docs`. Auth: `Authorization: Bearer`. Team header: `x-nutshell-team`, same as the rest of the app.

| Method | Path | Scope |
| --- | --- | --- |
| `GET` | `/v1/docs/books` | `docs:read` |
| `POST` | `/v1/docs/books` | `docs:write` |
| `GET` | `/v1/docs/books/{id}` | `docs:read` |
| `PATCH` | `/v1/docs/books/{id}` | `docs:write` |
| `DELETE` | `/v1/docs/books/{id}` | admin |
| `GET` | `/v1/docs/books/{id}/pages` | `docs:read` |
| `POST` | `/v1/docs/books/{id}/pages` | `docs:write` |
| `GET` | `/v1/docs/pages/{id}` | `docs:read`. Query `draft=1` needs write. |
| `PUT` | `/v1/docs/pages/{id}` | `docs:write`. Body is the full markdown. Header `Idempotency-Key` as chat already uses. |
| `POST` | `/v1/docs/pages/{id}/publish` | `docs:publish` |
| `GET` | `/v1/docs/pages/{id}/revisions` | `docs:read` |
| `GET` | `/v1/docs/revisions/{id}` | `docs:read` |
| `POST` | `/v1/docs/books/{id}/assets` | `docs:write`. Returns `asset://` id. |
| `GET` | `/v1/docs/assets/{id}` | `docs:read`. Short-lived redirect to R2. |
| `GET` | `/v1/docs/search?q=` | `docs:read`. Published bodies only. |

Errors use the board shape `{ "error": { "code", "message" } }` so `web/lib/board-auth.ts` and the chat client stay consistent.

Writes that mention a `project_key` confirm the project exists through the board API. The docs database does not become a second project store.

## MCP

New tools, registered in `src/mcp-http.ts` and then copied with `web/scripts/sync-mcp-tools.mjs`. Do not add them only to `Buc2AgentMCP/buc2agent_mcp/server.py`.

| Tool | Scope | Behavior |
| --- | --- | --- |
| `list_doc_books` | `docs:read` | Books for this team, optional `project_key` |
| `read_doc_page` | `docs:read` | Published body by book slug and page slug. `draft: true` requires `docs:write`. |
| `write_doc_page` | `docs:write` | Upsert a draft revision. Does not publish. |
| `publish_doc_page` | `docs:publish` | People only. |
| `search_docs` | `docs:read` | Same index as `GET /search` |
| `upload_doc_asset` | `docs:write` | Returns an id the markdown can cite. Bytes follow the files upload pattern if the payload is large: a presigned R2 PUT, then a complete call. |

`read_note` stays the files-service tool. Docs tools do not read folder notes, and note tools do not read books. A page in the UI can link a book page to a file the way `link_file_to_ticket` links files.

## Renderer rules

- Markdown via the library the app already uses for previews.
- MDX: compile with a component allow-list. No raw HTML unless it is the same set the chat preview already strips.
- No remote images. Only `asset://` and same-origin paths. This keeps the CSP change small.
- Ticket links and user mentions are the only product-aware syntax in v1.

## Milestones

| Milestone | Done when |
| --- | --- |
| M1. Schema and auth | D1 tables exist in staging. A bearer that fails board `/me/membership` gets 401. Scopes added in both `names.ts` files. No UI. |
| M2. Drafts | `PUT` page and `read_doc_page` round-trip a markdown body through R2. Revision numbers increase. Idempotency-Key dedupes. |
| M3. UI read and edit | `/books` list and editor on the Next app, proxied like `/api/fs`. Empty, error, and no-team states follow `NO_TEAM` in `shared/names.ts`. |
| M4. Publish and search | Publish pointer moves. FTS returns only published pages the caller can read. Agents can `search_docs`. |
| M5. Assets and upload | Images render via `asset://`. A folder of `.md` files becomes pages. Oversize and wrong types get a clear error. |
| M6. Project scope | A project page shows its book. ACL follows the project's team. Deleting a project does not delete the book automatically. It detaches `project_key` and an admin can delete it. |
| M7. MCP in the catalog | Tools show on the Agents page after `sync-mcp-tools.mjs`. `npm test` fails if a tool has no description, which the README already requires. |

M1 through M4 are the useful cut. M5 through M7 can follow without another storage migration.

## Risks

- **MDX** is a code-execution footgun. The allow-list is the mitigation. If it slips, ship Markdown only and keep the `format` column.
- **Two "docs" products.** Live Yjs documents and these books will confuse the nav. Name the book UI "Guides" or "Handbook" in the shell if a usability pass says so. The API can keep saying `docs`.
- **Search indexing lag.** The queue consumer can be down while publishes succeed. Readers still see the new body through D1's published pointer. Search is allowed to be behind. The UI should not claim otherwise.
- **Orphan R2 objects** after a failed transaction. A weekly sweep is enough at this size.
- **Scope drift** between `shared/names.ts` and the backend copy. The improvement list already calls out duplicated constants. Add the three scopes in one change.

## What this does not require

No Vercel product. No change to DocumentDB. No move of the files bucket. The Next app on OpenNext only needs a new proxy route and a nav entry, after the docs Worker exists.
