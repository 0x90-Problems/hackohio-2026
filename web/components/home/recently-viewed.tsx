"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"

import { ChevronLeftIcon, ChevronRightIcon, FileTextIcon, FolderIcon, FolderKanbanIcon, HashIcon, PenToolIcon, TicketIcon } from "@/components/icons"
import { timeAgo } from "@/lib/format"
import { readRecent, RECENT_HOURS, type RecentItem, type RecentKind } from "@/lib/recent"

// A card's width (w-52) and the gap between cards (gap-3), in pixels, to work out how many fit.
const CARD = 208
const GAP = 12
// Room kept for the two arrows (size-9 each) and their gaps, so the cards never push them off.
const ARROWS = 2 * (36 + 8)

const KINDS: Record<RecentKind, { label: string; icon: typeof FileTextIcon }> = {
  project: { label: "Project", icon: FolderKanbanIcon },
  ticket: { label: "Ticket", icon: TicketIcon },
  document: { label: "Document", icon: FileTextIcon },
  whiteboard: { label: "Whiteboard", icon: PenToolIcon },
  folder: { label: "Folder", icon: FolderIcon },
  channel: { label: "Chat", icon: HashIcon },
}

// Cards for what you opened in the last few hours, inside the welcome band: as many as fit across,
// and arrows page through the rest. Solid, so the stripes behind don't show through the text. Read
// after mount: the list lives in this browser, so the server can't render it. Nothing shows until
// there's something to show.
export function RecentlyViewed() {
  const [items, setItems] = useState<RecentItem[]>([])
  // How many fit across the row right now; it's measured, and measured again when the window resizes.
  const [fits, setFits] = useState(1)
  // Which screenful of the history is showing.
  const [page, setPage] = useState(0)
  const measure = useCallback((row: HTMLDivElement | null) => {
    if (!row) return
    const update = () => setFits(Math.max(1, Math.floor((row.clientWidth - ARROWS + GAP) / (CARD + GAP))))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(row)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const since = Date.now() - RECENT_HOURS * 3_600_000
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage only exists after mount
    setItems(readRecent().filter((item) => Date.parse(item.viewed_at) >= since))
  }, [])
  if (items.length === 0) return null

  const now = new Date()
  const pages = Math.ceil(items.length / fits)
  const shown = Math.min(page, pages - 1)
  const first = shown * fits
  return (
    <div ref={measure} className="w-full max-w-screen-xl pt-6 text-left duration-300 animate-in fade-in">
      <h2 className="mb-3 text-center text-xs font-medium tracking-wide text-white/75 uppercase">Recently viewed</h2>
      {/* One centered row with only as many cards as fit across (no scrolling), the arrows right beside it. */}
      <div className="mx-auto flex w-max max-w-full items-center gap-2">
        {pages > 1 ? <PageArrow direction="back" disabled={shown === 0} onClick={() => setPage(shown - 1)} /> : null}
      <ul className="flex gap-3 pt-1 pb-2">
        {items.slice(first, first + fits).map((item) => {
          const kind = KINDS[item.kind] ?? KINDS.document
          const Icon = kind.icon
          return (
            <li key={`${item.kind}:${item.id}`} className="w-52 shrink-0">
              <Link
                href={item.href}
                className="group flex h-full flex-col gap-2 rounded-xl border border-white/15 bg-[oklch(0.26_0_0)] p-3 shadow-md shadow-black/30 transition duration-200 hover:-translate-y-0.5 hover:border-white/30 hover:bg-[oklch(0.3_0_0)] hover:shadow-lg hover:shadow-black/40 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none motion-reduce:transition-none motion-reduce:hover:translate-y-0"
              >
                <span className="flex items-center gap-2 text-xs text-white/75">
                  <span className="flex size-6 items-center justify-center rounded-md bg-white/15 text-white">
                    <Icon className="size-3.5" aria-hidden="true" />
                  </span>
                  {kind.label}
                  <span className="ml-auto">{timeAgo(new Date(item.viewed_at), now)}</span>
                </span>
                <span className="line-clamp-2 text-sm font-medium text-white">{item.title}</span>
                {item.detail ? <span className="truncate text-xs text-white/70">{item.detail}</span> : null}
              </Link>
            </li>
          )
        })}
      </ul>
        {pages > 1 ? <PageArrow direction="forward" disabled={shown === pages - 1} onClick={() => setPage(shown + 1)} /> : null}
      </div>
      {pages > 1 ? (
        <p className="mt-1 text-center text-xs text-white/60 tabular-nums">
          {first + 1}–{Math.min(items.length, first + fits)} of {items.length} · last {RECENT_HOURS} hours
        </p>
      ) : null}
    </div>
  )
}

function PageArrow({ direction, disabled, onClick }: { direction: "back" | "forward"; disabled: boolean; onClick: () => void }) {
  const Icon = direction === "back" ? ChevronLeftIcon : ChevronRightIcon
  return (
    <button
      type="button"
      aria-label={direction === "back" ? "Newer" : "Older"}
      disabled={disabled}
      onClick={onClick}
      className="flex size-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-30"
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  )
}
