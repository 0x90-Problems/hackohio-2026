"use client"

import { useState } from "react"
import Link from "next/link"

import type { Ticket } from "@/lib/types"
import { categoryName } from "@/lib/categories"
import { timeAgo } from "@/lib/format"
import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon } from "@/components/icons"
import { ActorBadge } from "@/components/actor-badge"
import { ApprovalPanel } from "@/components/board/approval-panel"
import { ticketHref } from "@/components/board/ticket-panel"
import { MarkdownView } from "@/components/markdown-view"
import { projectKeyOf, useProjects } from "@/components/projects/projects-store"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

export type QueueItem = { ticket: Ticket; approval: boolean }

const LATEST_COMMENTS = 2
// How many the list shows at once; stepping past them turns its page.
const LIST_PAGE = 8

/**
 * Everything waiting on you, one at a time: a list on the left, a brief of the chosen ticket on
 * the right (where it's going, who asked, its description and latest comments) with Approve and
 * Send back right there. "Open card" goes to the full ticket. When one is dealt with, the next
 * one comes up.
 */
export function ReviewQueue({ items, open, onOpenChange }: { items: QueueItem[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  // The chosen one, and where it sat: once it's dealt with it leaves the list, and the one that
  // takes its place comes up next.
  const [chosen, setChosen] = useState<{ key: string; index: number }>({ key: "", index: 0 })
  const found = items.findIndex((item) => item.ticket.key === chosen.key)
  const index = found >= 0 ? found : Math.min(chosen.index, items.length - 1)
  const current = items[index]
  // The list's page: follows the chosen one, and its arrows browse on their own.
  const [page, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(items.length / LIST_PAGE))
  const shownPage = Math.min(page, pages - 1)
  const choose = (at: number) => {
    const item = items[at]
    if (!item) return
    setChosen({ key: item.ticket.key, index: at })
    setPage(Math.floor(at / LIST_PAGE))
  }
  const go = (step: number) => choose((index + step + items.length) % items.length)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* One fixed size, so it doesn't jump between short and long tickets; the brief scrolls inside. */}
      <DialogContent
        className="grid h-[min(85svh,42rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-4xl"
        onKeyDown={(event) => {
          // Arrow keys step through, unless you're typing a reason.
          if ((event.target as HTMLElement).closest("textarea, input")) return
          const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0
          if (!step) return
          event.preventDefault()
          go(step)
        }}
      >
        <DialogHeader className="border-b p-4 pr-12">
          <DialogTitle>Waiting on you</DialogTitle>
          <DialogDescription>
            {items.length === 0 ? "All done." : `${items.length} to go · arrow keys move between them`}
          </DialogDescription>
        </DialogHeader>
        {items.length === 0 || !current ? (
          <p className="p-8 text-center text-sm text-muted-foreground">Nothing is waiting on you. Nice.</p>
        ) : (
          <div className="grid min-h-0 md:grid-cols-[16rem_minmax(0,1fr)]">
            <div className="hidden min-h-0 flex-col border-r md:flex">
            <ul aria-label="Waiting on you" className="min-h-0 flex-1 overflow-y-auto p-2">
              {items.slice(shownPage * LIST_PAGE, (shownPage + 1) * LIST_PAGE).map((item, offset) => (
                <li key={item.ticket.key}>
                  <button
                    type="button"
                    aria-current={item === current ? "true" : undefined}
                    onClick={() => choose(shownPage * LIST_PAGE + offset)}
                    className={cn(
                      "flex w-full flex-col gap-0.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                      item === current && "bg-muted"
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="font-mono">{item.ticket.key}</span>
                      <span>· {item.approval ? "Approve close" : "Review"}</span>
                    </span>
                    <span className="line-clamp-2 font-medium">{item.ticket.title}</span>
                  </button>
                </li>
              ))}
            </ul>
            {pages > 1 ? (
              <nav aria-label="List pages" className="flex items-center justify-between gap-2 border-t px-2 py-1.5 text-xs text-muted-foreground">
                <Button variant="ghost" size="icon" className="size-7" aria-label="Previous page" disabled={shownPage === 0} onClick={() => setPage(shownPage - 1)}>
                  <ChevronLeftIcon aria-hidden="true" />
                </Button>
                <span className="tabular-nums">
                  {shownPage * LIST_PAGE + 1}–{Math.min(items.length, (shownPage + 1) * LIST_PAGE)} of {items.length}
                </span>
                <Button variant="ghost" size="icon" className="size-7" aria-label="Next page" disabled={shownPage === pages - 1} onClick={() => setPage(shownPage + 1)}>
                  <ChevronRightIcon aria-hidden="true" />
                </Button>
              </nav>
            ) : null}
            </div>
            <Brief key={current.ticket.key} item={current} position={`${index + 1} of ${items.length}`} onStep={go} onDone={() => onOpenChange(false)} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Brief({ item, position, onStep, onDone }: { item: QueueItem; position: string; onStep: (step: number) => void; onDone: () => void }) {
  const store = useProjects()
  const { ticket } = item
  const projectKey = projectKeyOf(ticket.key)
  const project = store.projects.find((p) => p.key === projectKey)
  const categories = store.categoriesOf(projectKey)
  const request = ticket.approval_request
  const comments = store.comments.filter((comment) => comment.ticket_key === ticket.key).slice(-LATEST_COMMENTS)

  return (
    <article aria-label={`${ticket.key} brief`} className="flex min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        <div className="flex flex-col gap-1">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-mono">{ticket.key}</span>
            {project ? <span>· {project.name}</span> : null}
            <Badge variant="outline">{item.approval ? "Approve close" : "Review"}</Badge>
          </p>
          <h2 className="text-xl font-semibold tracking-tight">{ticket.title}</h2>
        </div>

        {request ? (
          <p className="flex flex-wrap items-center gap-1.5 text-sm">
            <ActorBadge actor={request.by} interactive={false} />
            <span className="text-muted-foreground">asked to move it</span>
            <span className="font-medium">{categoryName(request.from, categories)}</span>
            <ArrowRightIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span className="font-medium">{categoryName(request.to, categories)}</span>
            <span className="text-muted-foreground">· {timeAgo(request.at)} ago</span>
          </p>
        ) : (
          <p className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="text-muted-foreground">In</span>
            <span className="font-medium">{categoryName(ticket.status, categories)}</span>
            <span className="text-muted-foreground">· opened by</span>
            <ActorBadge actor={ticket.created_by} interactive={false} />
          </p>
        )}

        <section aria-label="Description" className="flex flex-col gap-1">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Description</h3>
          {ticket.description?.trim() ? (
            <div className="max-h-48 overflow-y-auto rounded-lg border p-3">
              <MarkdownView markdown={ticket.description} compact />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No description.</p>
          )}
        </section>

        <section aria-label="Latest comments" className="flex flex-col gap-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Latest comments</h3>
          {comments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No comments yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {comments.map((comment) => (
                <li key={`${comment.created_at.toISOString()}:${comment.author.id}`} className="rounded-lg bg-muted/50 p-3 text-sm">
                  <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                    <ActorBadge actor={comment.author} interactive={false} />
                    <span>{timeAgo(comment.created_at)} ago</span>
                  </div>
                  <div className="line-clamp-4">
                    <MarkdownView markdown={comment.body} compact />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {item.approval ? <ApprovalPanel ticket={ticket} categories={categories} /> : null}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t p-3">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => onStep(-1)} aria-label="Previous">
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums">{position}</span>
          <Button variant="ghost" size="sm" onClick={() => onStep(1)} aria-label="Next">
            <ChevronRightIcon aria-hidden="true" />
          </Button>
        </div>
        <Button asChild variant="outline" size="sm" onClick={onDone}>
          <Link href={ticketHref(ticket.key)}>
            <ExternalLinkIcon data-icon="inline-start" aria-hidden="true" />
            Open card
          </Link>
        </Button>
      </footer>
    </article>
  )
}
