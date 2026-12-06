# Agent handoff

This page is for a person or an agent continuing the work in another tool. The planning pack is documentation only. No Vercel project, Cloudflare account, DNS record, or application source file was changed to produce it.

## Where the work is

- Repo: `0x90-Problems/hackohio-2026`
- Branch: `cursor/boardgentic-cloudflare-plan-bbc4`
- Site config: `mkdocs.yml` at the repo root
- Pins: `requirements-mkdocs.txt` (`mkdocs==1.6.1`, `mkdocs-material==9.6.22`)
- Pages: `docs/index.md`, `docs/inventory.md`, `docs/migration.md`, `docs/namespacing.md`, `docs/improvements.md`, `docs/docs-feature.md`, `docs/board-notes.md`, `docs/palette.md`, this file
- Theme CSS: `docs/stylesheets/plan.css`
- Zip for offline reading: `boardgentic-plan-docs.zip` (same set of files)

Build locally:

```text
python -m venv .venv
.venv/bin/pip install -r requirements-mkdocs.txt
mkdocs serve
```

`mkdocs build` writes `site/`. That directory is generated. Do not commit it. `docs/architecture`, `docs/design`, `docs/libraries`, `docs/backend`, `docs/schema.md`, and `docs/demo-script.md` stay in git and are listed in `exclude_docs` so this site has one job.

## What was read

| Repo | How | Branch |
| --- | --- | --- |
| hackohio-2026 | Working tree | `main` at the time of the branch |
| 0x90-NextJS-Backend | GitHub contents API | `main` |
| nextjsapp | GitHub contents API | `nazy-u-nextjs-app-extraction` |
| Buc2AgentTerraform | GitHub contents API | `main` |
| Buc2AgentMCP | GitHub contents API | `main` |
| Buc2AgentNamespaceGitTracking | GitHub contents API | `main` |

`gh repo view` on the private repos returned not found with the CLI token in this environment. The contents API could read them. If your tool only has `gh` and those commands 404, the private inventories in `docs/inventory.md` are still usable, and you should re-check versions before implementing.

Secrets were not fetched. SSM, Vercel env values, Cloudflare tokens, and `.env.local` were not opened.

## Decisions already written down

- First Cloudflare cutover is the Next.js site via OpenNext, which the repo already depends on (`@opennextjs/cloudflare` 1.20.16).
- vinext is not the first path.
- DocumentDB, DynamoDB, Redis, API Gateway WebSockets, ClamAV, and buck-track stay on AWS.
- New handbook storage is D1 plus R2, and it is a new feature, not a migration of the board.
- Host `app.boardgentic.com` for the product. Do not put tenant slugs on the zone apex.
- MCP hostname is bearer-only. The website is the one behind Access.
- Product name in code is still NutShell. Do not rename strings until the Worker is proven.

## Do not do these next

- Do not `terraform apply`, `wrangler deploy`, or change the Vercel project from a docs-only task.
- Do not port `src/store.ts` or `buc2agent_mcp/server.py` onto a Worker as the migration.
- Do not copy `LOCAL_LOGIN_PASSWORD_HASH`, `MONGODB_URI`, `NEXTAUTH_SECRET`, or LDAP admin credentials into Worker secrets.
- Do not deploy `nextjsapp` as the Boardgentic frontend.
- Do not mention internal nicknames that are outside this pack. The product names to use are NutShell (current) and Boardgentic (the rename).

## Open questions the team still owns

- Is `0x90-board-api.vercel.app` still receiving traffic, or is API Gateway the only board origin? The web app already prefers the gateway and the backend README still names Vercel.
- Is `ALLOW_LOCAL_LOGIN` set on the Lambda right now? The code allows it. The env value was not read.
- Which AWS stage name is production for every `infra/services/*` stack, and which DocumentDB endpoint is live? `docs/schema.md` describes the shape. Endpoints change. Re-read `Buc2AgentTerraform/docs/endpoints.md` before a cutover.
- Scanner env names inside `nextjsapp/scanner/worker.mjs` were not copied into the inventory. Read that file before moving the queue.
- A default-branch check for `nextjsapp` via `gh` failed in this environment. The extraction branch was readable and matches the team's stated default. Confirm with `git remote show` before deleting anything.
- Workers AI versus Bedrock for Nutty is an explicit spike in `docs/migration.md`, not a decision.

## Implementation order when someone leaves planning

The order in `docs/improvements.md` (session cookie, chat auth, CI, fail-closed origins) comes before DNS. The phase table in `docs/migration.md` is the hosting sequence. `docs/board-notes.md` is the same work split into cards.

## Palette and docs conventions

Follow `docs/palette.md` and `web/CLAUDE.md`: scarlet `#bb0620` for the primary action only, no blue or purple in the UI. Shared identifiers go in `shared/names.ts` and the backend `src/names.ts` together. Field names for board data match `docs/schema.md`.

## Files touched by this task

Only the planning site: `mkdocs.yml`, `requirements-mkdocs.txt`, `docs/stylesheets/plan.css`, and the markdown pages listed above. Application code, workflows, Terraform, and lockfiles were not edited.
