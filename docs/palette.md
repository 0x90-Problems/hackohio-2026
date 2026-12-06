# Color palette

Boardgentic keeps the NutShell palette. Scarlet is the primary color. Everything else is neutral, brown, or tan from the mark. Blue and purple are not part of the UI. `web/CLAUDE.md` says primary red is only for the main action (new ticket, approve, publish). Destructive actions use the `destructive` token, not scarlet.

Source of the hex values: `web/app/globals.css` (`:root` brand variables). The docs site at `site-docs/docs/stylesheets/nutshell.css` uses the same scarlet. This planning site loads `docs/stylesheets/plan.css`, which sets Material's `custom` primary to those values.

## Brand

| Token | Hex | Use |
| --- | --- | --- |
| `--brand-scarlet` | `#bb0620` | Primary actions, links in the docs theme, sidebar primary |
| `--brand-brown` | `#532817` | Illustration nut body |
| `--brand-tan` | `#c8956a` | Illustration highlight |
| `--brand-gray` | `#606060` | Secondary text and icons |
| `--brand-silver` | `#bfbfbf` | Borders and dividers only. Too light for text |
| `--brand-surface` | `#efefef` | Muted surfaces |
| `--brand-cream` | `#faf9f6` | Page background in light mode |

Light mode sets `--background` to cream and `--primary` to scarlet (`web/app/globals.css`).

## Scarlet ramp used by the docs theme

| Role | Hex |
| --- | --- |
| Primary | `#bb0620` |
| Primary light | `#d63a4f` |
| Primary dark | `#8f0418` |
| Dark-scheme primary | `#e0485c` |
| Dark-scheme light | `#ea7282` |

## Activity graph

From the same file. Empty to busiest:

| Token | Hex |
| --- | --- |
| `--heat-0` | `#ebe9e4` |
| `--heat-1` | `#f2b8bf` |
| `--heat-2` | `#e2707f` |
| `--heat-3` | `#c92a3f` |
| `--heat-4` | `#8f0518` |

## Illustrations

| Token | Value |
| --- | --- |
| `--illo-line` | `#8a8a8a` |
| `--illo-fill` | `#e4e2dd` |
| `--illo-soft` | `#efede8` |
| `--illo-paper` | `#ffffff` |
| `--illo-nut` | brown `#532817` |
| `--illo-nut-eye` | tan `#c8956a` |
| `--illo-accent` | scarlet `#bb0620` |

## Category colors

Board columns use the names in `shared/names.ts`: `gray`, `red`, `orange`, `amber`, `green`, `teal`, `pink`. Those names are data, not a second brand palette. They must not introduce blue or purple.

## Docs theme rules

- Light scheme: Material `default`, primary `custom`.
- Dark scheme: Material `slate`, primary `custom`. Slate is a neutral gray scheme. The accent stays scarlet, not a blue link color.
- Note and info admonitions are recolored to `#737373` in `plan.css`, because Material's default note color is blue.
- Code keywords use scarlet or gray, matching `site-docs/docs/stylesheets/nutshell.css`.

## Type

`web/CLAUDE.md` specifies Inter for the product (shadcn preset Maia, Neutral base, Red theme). `mkdocs.yml` sets the text font to Inter and the code font to Roboto Mono. If Inter is unavailable offline, Material falls back to its default sans. Do not introduce a display face for the planning site.
