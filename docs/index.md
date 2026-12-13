# Boardgentic planning

NutShell is the 0x90 Problems project board for people and AI agents. The product name is changing to **Boardgentic**, on [boardgentic.com](https://boardgentic.com). The web app people open today is the public repo `hackohio-2026`, deployed to Vercel at `hackohio-2026-eta.vercel.app`, with a Cloudflare Worker path already sketched and not yet the public hostname.

This site is a planning pack. It does not change application code, Terraform, DNS, or any Vercel or Cloudflare account.

| Page | What it decides |
| --- | --- |
| [Inventory](inventory.md) | What each repo actually runs, which env names exist, and which Vercel features are in use |
| [Cloudflare migration](migration.md) | Where each piece should land, what blocks a cutover, and how to roll back |
| [Domain names](namespacing.md) | Hostnames, Worker names, preview URLs, and API paths on `boardgentic.com` |
| [Improvement feedback](improvements.md) | Ranked review of architecture, security, tests, CI, and docs |
| [In-product documentation](docs-feature.md) | A docs area inside the product, including MCP and an HTTP API |
| [Board notes](board-notes.md) | Short cards ready to paste onto the project board |
| [Color palette](palette.md) | The scarlet and neutral colors this site and the app share |
| [Agent handoff](handoff.md) | How to continue this work in another tool |

## How this was read

`hackohio-2026` was read from the working tree on `main` (then this branch). The four private repos were read through the GitHub contents API on 2026-12-06:

- `0x90-NextJS-Backend` on `main`
- `nextjsapp` on `nazy-u-nextjs-app-extraction`
- `Buc2AgentTerraform` on `main`
- `Buc2AgentMCP` on `main`
- `Buc2AgentNamespaceGitTracking` on `main`

`gh repo view` for those private repos returned "could not resolve," so this pack does not claim the `gh` CLI token can clone them. File paths cited from those repos were returned by the contents API. Values of secrets were not requested and are not written here.

## What is already moving

The web app is not a blank Vercel project waiting for a first Cloudflare design.

- `web/wrangler.jsonc` names a Worker `nutshell`, built by `@opennextjs/cloudflare` `1.20.16`, with `nodejs_compat`.
- `web/scripts/cf-build.mjs` and `npm run cf:deploy` are the build.
- `.github/workflows/cloudflare.yml` deploys `main` when `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set, and otherwise no-ops.
- The comment in `wrangler.jsonc` says the Worker is served at `nutshell.<account>.workers.dev` and kept private with Cloudflare Access.

The board, files, chat, documents, and whiteboards that the UI calls are AWS API Gateway origins, not Vercel. Moving the website off Vercel does not move those services.

## Reading order

Start with the inventory if you need facts. Start with the migration page if you need a sequence. Paste [board notes](board-notes.md) onto the board when the team is ready to track the work. Existing product documents (`docs/schema.md`, `docs/demo-script.md`, the PDFs under `docs/architecture`) stay in the repo and are excluded from this MkDocs nav so the planning site stays one topic.
