"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"

import { EVENT_ACTIONS } from "@/shared/names"
import { useAuthUser } from "@/components/auth/auth-gate"
import { ActorBadge } from "@/components/actor-badge"
import { ticketHref } from "@/components/board/ticket-panel"
import { waitingOnYou } from "@/components/home/pending-actions"
import { BellIcon } from "@/components/icons"
import { projectKeyOf, useProjects } from "@/components/projects/projects-store"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { categoryName } from "@/lib/categories"
import { timeAgo } from "@/lib/format"
import { notificationsFor, unreadCount } from "@/lib/notifications"
import { cn } from "@/lib/utils"

const SEEN_KEY = "nutshell.notifications.seen."

function readSeen(userId: string): Date | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY + userId)
    return raw && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : null
  } catch {
    return null
  }
}

function writeSeen(userId: string, at: Date) {
  try {
    localStorage.setItem(SEEN_KEY + userId, at.toISOString())
  } catch {
    // storage blocked: the count comes back next visit
  }
}

// The bell in the header: what happened to you on the board (approvals and reviews waiting on you,
// comments on your tickets, @mentions, your tickets moved, approved or sent back), newest first.
// Opening it marks everything read; what was new stays marked while it's open.
export function NotificationsBell() {
  const account = useAuthUser()
  const store = useProjects()
  const [open, setOpen] = useState(false)
  const [seenAt, setSeenAt] = useState<Date | null>(null)
  // When it was opened, the last look before that: items newer than it get a dot.
  const [newSince, setNewSince] = useState<Date | null>(null)
  const userId = account?._id ?? ""

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage only exists after mount
    if (userId) setSeenAt(readSeen(userId))
  }, [userId])

  const items = useMemo(() => {
    if (!account) return []
    const { approvals, reviews } = waitingOnYou(store.tickets, account)
    return notificationsFor({
      me: { id: account._id, name: account.name, username: account.auth_username },
      tickets: store.tickets,
      comments: store.comments,
      events: store.activity,
      approvals,
      reviews,
      actions: EVENT_ACTIONS,
      columnName: (ticketKey, slug) => categoryName(slug, store.categoriesOf(projectKeyOf(ticketKey))),
    })
  }, [account, store])

  if (!account) return null
  const unread = unreadCount(items, seenAt)
  const badge = unread > 99 ? "99+" : String(unread)

  function toggle(next: boolean) {
    setOpen(next)
    if (!next) return
    const now = new Date()
    setNewSince(seenAt)
    setSeenAt(now)
    writeSeen(userId, now)
  }

  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Notifications, ${badge} new` : "Notifications"}>
          <BellIcon aria-hidden="true" />
          {unread ? (
            <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-foreground px-1 text-center text-[10px] leading-4 font-medium text-background" aria-hidden="true">
              {badge}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-[min(70svh,32rem)] w-[min(24rem,calc(100vw-2rem))] flex-col gap-0 p-0">
        <div className="border-b px-4 py-3">
          <h2 className="text-sm font-semibold">Notifications</h2>
          <p className="text-xs text-muted-foreground">The last two weeks, newest first</p>
        </div>
        {items.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing yet. Approvals, comments on your tickets and @mentions show up here.</p>
        ) : (
          <ul aria-label="Notifications" className="min-h-0 flex-1 divide-y overflow-y-auto">
            {items.map((item) => {
              const isNew = !newSince || item.at.getTime() > newSince.getTime()
              return (
                <li key={item.id}>
                  <Link
                    href={ticketHref(item.ticket_key)}
                    onClick={() => setOpen(false)}
                    className={cn("flex gap-3 px-4 py-3 text-sm transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none", isNew && "bg-muted/30")}
                  >
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", isNew ? "bg-foreground" : "bg-transparent")} aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <ActorBadge actor={item.actor} interactive={false} />
                        <span className="text-muted-foreground">{item.text}</span>
                        <span className="font-mono text-xs">{item.ticket_key}</span>
                        {item.after ? <span className="text-muted-foreground">{item.after}</span> : null}
                      </span>
                      <span className="truncate font-medium">{item.title}</span>
                      {item.detail ? <span className="line-clamp-2 text-xs text-muted-foreground">{item.detail}</span> : null}
                      <span className="text-xs text-muted-foreground">
                        {timeAgo(item.at) === "just now" ? "just now" : `${timeAgo(item.at)} ago`}
                        {isNew ? <span className="sr-only"> · new</span> : null}
                      </span>
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
