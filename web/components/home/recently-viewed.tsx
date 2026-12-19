"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"

import { FileTextIcon, FolderIcon, FolderKanbanIcon, HashIcon, PenToolIcon, TicketIcon } from "@/components/icons"
import { timeAgo } from "@/lib/format"
import { readRecent, type RecentItem, type RecentKind } from "@/lib/recent"

const SHOWN = 8
// A card's width (w-52) and the gap between cards (gap-3), in pixels, to work out how many fit.
const CARD = 208
const GAP = 12

const KINDS: Record<RecentKind, { label: string; icon: typeof FileTextIcon }> = {
  project: { label: "Project", icon: FolderKanbanIcon },
  ticket: { label: "Ticket", icon: TicketIcon },
  document: { label: "Document", icon: FileTextIcon },
  whiteboard: { label: "Whiteboard", icon: PenToolIcon },
  folder: { label: "Folder", icon: FolderIcon },
  channel: { label: "Chat", icon: HashIcon },
}

// Cards for what you opened lately, inside the welcome band. Solid, so the stripes behind don't
// show through the text. Read after mount: the list lives in this browser, so the server can't
// render it. Nothing shows until there's something to show.
export function RecentlyViewed() {
  const [items, setItems] = useState<RecentItem[]>([])
  // How many fit across the row right now; it's measured, and measured again when the window resizes.
  const [fits, setFits] = useState(SHOWN)
  const measure = useCallback((row: HTMLDivElement | null) => {
    if (!row) return
    const update = () => setFits(Math.max(1, Math.floor((row.clientWidth + GAP) / (CARD + GAP))))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(row)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage only exists after mount
    setItems(readRecent().slice(0, SHOWN))
  }, [])
  if (items.length === 0) return null

  const now = new Date()
  return (
    <div ref={measure} className="w-full max-w-5xl pt-6 text-left duration-300 animate-in fade-in">
      <h2 className="mb-3 text-center text-xs font-medium tracking-wide text-white/75 uppercase">Recently viewed</h2>
      {/* One row, centered under the buttons, with only as many cards as fit across: no scrolling. */}
      <ul className="mx-auto flex w-max max-w-full gap-3 pt-1 pb-2">
        {items.slice(0, fits).map((item) => {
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
    </div>
  )
}
