"use client"

import { useState, useSyncExternalStore, type ReactNode } from "react"
import type { Category, ProjectLayout, Ticket } from "@/lib/types"
import type { FieldDef } from "@/lib/table-fields"
import type { FieldDraft, Person } from "@/components/board/table-fields"
import { TicketOwnerBadge } from "@/components/actor-badge"
import { DeleteCardButton } from "@/components/board/delete-card-button"
import { TableView } from "@/components/board/table-view"
import { TimelineView } from "@/components/board/timeline-view"
import { Button } from "@/components/ui/button"

// Changelog is every project's last tab: the board's activity, newest first.
export type ProjectView = "board" | "table" | "calendar" | "timeline" | "changelog"

export function projectViewOptions(layout: ProjectLayout | undefined): ProjectView[] {
  if (layout === "table") return ["table", "board", "calendar", "changelog"]
  if (layout === "roadmap") return ["timeline", "board", "calendar", "changelog"]
  return ["board", "calendar", "changelog"]
}

export function defaultProjectView(layout: ProjectLayout | undefined): ProjectView {
  if (layout === "table") return "table"
  if (layout === "roadmap") return "timeline"
  return "board"
}

export type ProjectFilters = {
  owner: string
}

// The view each project shows (Board, Table...), shared by the left navigation and the project
// page and kept for the tab (sessionStorage), so opening and closing a ticket keeps it.
const VIEW_KEY = "nutshell.projectView."
const viewListeners = new Set<() => void>()
const viewCache = new Map<string, string | null>()

function storedView(projectKey: string): string | null {
  if (!viewCache.has(projectKey)) {
    let saved: string | null = null
    try {
      saved = sessionStorage.getItem(VIEW_KEY + projectKey)
    } catch {
      saved = null
    }
    viewCache.set(projectKey, saved)
  }
  return viewCache.get(projectKey) ?? null
}

export function setProjectView(projectKey: string, view: ProjectView) {
  viewCache.set(projectKey, view)
  try {
    sessionStorage.setItem(VIEW_KEY + projectKey, view)
  } catch {
    // Private windows can refuse storage; the view still changes for this page.
  }
  for (const listener of viewListeners) listener()
}

function subscribeViews(listener: () => void) {
  viewListeners.add(listener)
  return () => viewListeners.delete(listener)
}

/** The project's current view: the one picked last, if this layout has it, else the layout's default. */
export function useProjectView(projectKey: string, layout: ProjectLayout | undefined): ProjectView {
  const saved = useSyncExternalStore(subscribeViews, () => storedView(projectKey), () => null)
  const options = projectViewOptions(layout)
  return saved && (options as string[]).includes(saved) ? (saved as ProjectView) : defaultProjectView(layout)
}

export const VIEW_LABELS: Record<ProjectView, string> = {
  board: "Board",
  table: "Table",
  calendar: "Calendar",
  timeline: "Timeline",
  changelog: "Changelog",
}

export function ticketOwnerId(ticket: Ticket) {
  const creator = ticket.created_by
  const defaultOwner =
    "acting_for" in creator ? creator.acting_for : creator.id
  return ticket.owner_id ?? defaultOwner
}

export function filterProjectTickets(
  tickets: Ticket[],
  filters: ProjectFilters
) {
  return tickets.filter(
    (ticket) => !filters.owner || ticketOwnerId(ticket) === filters.owner
  )
}

export function ProjectViews({
  tickets,
  categories,
  fields,
  owners,
  view,
  filters,
  onFiltersChange,
  onOpenTicket,
  onDueDateChange,
  onDatesChange,
  onMoveCategory,
  onRenameCategory,
  onDelete,
  onFieldsChange,
  onFieldValue,
  changelog,
}: {
  tickets: Ticket[]
  categories: Category[]
  fields: FieldDef[]
  owners: Person[]
  view: ProjectView
  filters: ProjectFilters
  onFiltersChange: (filters: ProjectFilters) => void
  onOpenTicket: (ticket: Ticket) => void
  onDueDateChange: (ticketKey: string, date: string) => void
  onDatesChange: (ticketKey: string, start: string, due: string) => void
  onMoveCategory: (slug: string, toIndex: number) => void
  onRenameCategory?: (slug: string, name: string) => void
  onDelete: (ticketKey: string) => void
  onFieldsChange?: (fields: FieldDraft[]) => Promise<boolean>
  onFieldValue?: (ticketKey: string, field: FieldDef, value: string) => void
  changelog: ReactNode
}) {
  const filteredTickets = filterProjectTickets(tickets, filters)

  return (
    <section className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Views are picked in the left navigation's project section. */}
        <h2 className="text-sm font-medium text-muted-foreground">{VIEW_LABELS[view]}</h2>
        {view !== "changelog" && (
        <label className="flex items-center gap-2 text-sm">
          Filter by owner
          <select
            aria-label="Filter by owner"
            value={filters.owner}
            onChange={(event) =>
              onFiltersChange({ ...filters, owner: event.target.value })
            }
            className="h-9 min-w-36 rounded-md border bg-background px-2"
          >
            <option value="">All owners</option>
            {owners.map((owner) => (
              <option key={owner._id} value={owner._id}>
                {owner.name}
              </option>
            ))}
          </select>
        </label>
        )}
      </div>
      {view === "changelog" && changelog}
      {view === "table" && (
        <TableView
          tickets={filteredTickets}
          categories={categories}
          fields={fields}
          users={owners}
          onOpenTicket={onOpenTicket}
          onMoveCategory={onMoveCategory}
          onRenameCategory={onRenameCategory}
          onDelete={onDelete}
          onFieldsChange={onFieldsChange}
          onFieldValue={onFieldValue}
        />
      )}
      {view === "timeline" && (
        <TimelineView
          tickets={filteredTickets}
          categories={categories}
          onOpenTicket={onOpenTicket}
          onDatesChange={onDatesChange}
        />
      )}
      {view === "calendar" && (
        <CalendarView
          tickets={filteredTickets}
          onOpenTicket={onOpenTicket}
          onDueDateChange={onDueDateChange}
          onDelete={onDelete}
        />
      )}
    </section>
  )
}

function formatDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

function CalendarView({
  tickets,
  onOpenTicket,
  onDueDateChange,
  onDelete,
}: {
  tickets: Ticket[]
  onOpenTicket: (ticket: Ticket) => void
  onDueDateChange: (ticketKey: string, date: string) => void
  onDelete: (ticketKey: string) => void
}) {
  const [monthOffset, setMonthOffset] = useState(0)
  const [draggingTicket, setDraggingTicket] = useState<string | null>(null)
  const now = new Date()
  const activeMonth = new Date(
    now.getFullYear(),
    now.getMonth() + monthOffset,
    1
  )
  const daysInMonth = new Date(
    activeMonth.getFullYear(),
    activeMonth.getMonth() + 1,
    0
  ).getDate()
  const days = Array.from(
    { length: daysInMonth },
    (_, index) =>
      new Date(activeMonth.getFullYear(), activeMonth.getMonth(), index + 1)
  )
  const title = activeMonth.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  })

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b bg-background/95 py-2 backdrop-blur">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setMonthOffset((value) => value - 1)}
          aria-label="Previous month"
        >
          ←
        </Button>
        <Button variant="outline" size="sm" onClick={() => setMonthOffset(0)}>
          Today
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setMonthOffset((value) => value + 1)}
          aria-label="Next month"
        >
          →
        </Button>
        <h2 className="ml-2 font-semibold">{title}</h2>
      </div>
      <div className="w-full min-w-0 overflow-hidden rounded-lg border">
        <div className="grid w-full grid-cols-7 [grid-template-columns:repeat(7,minmax(0,1fr))]">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
            <div
              key={day}
              className="border-r border-b bg-muted/30 p-2 text-xs font-medium text-muted-foreground"
            >
              {day}
            </div>
          ))}
          {Array.from({ length: days[0].getDay() }, (_, index) => (
            <div
              key={`pad-${index}`}
              aria-hidden="true"
              className="min-h-24 border-r border-b bg-muted/10"
            />
          ))}
          {days.map((day) => {
            const date = formatDate(day)
            const dayTickets = tickets.filter(
              (ticket) => ticket.due_date === date
            )

            return (
              <div
                key={date}
                onDragOver={(event) => {
                  if (draggingTicket) event.preventDefault()
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  if (draggingTicket) {
                    onDueDateChange(draggingTicket, date)
                    setDraggingTicket(null)
                  }
                }}
                className="min-h-24 min-w-0 overflow-hidden border-r border-b p-1.5"
              >
                <span className="text-xs text-muted-foreground">
                  {day.getDate()}
                </span>
                <div className="mt-1 flex flex-col gap-1">
                  {dayTickets.map((ticket) => (
                    <div
                      key={ticket.key}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/plain", ticket.key)
                        setDraggingTicket(ticket.key)
                      }}
                      onDragEnd={() => setDraggingTicket(null)}
                      className="min-w-0 rounded bg-muted p-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenTicket(ticket)}
                        className="block w-full truncate text-left text-xs font-medium hover:underline"
                        title={`${ticket.title} · ${ticket.key}`}
                      >
                        {ticket.title}
                      </button>
                      <div className="mt-1 flex items-center justify-between gap-1 overflow-hidden text-xs">
                        <TicketOwnerBadge ticket={ticket} />
                        <DeleteCardButton ticketKey={ticket.key} onDelete={onDelete} />
                      </div>
                      <input
                        aria-label={`Edit due date ${ticket.key}`}
                        type="date"
                        value={ticket.due_date ?? ""}
                        onChange={(event) =>
                          onDueDateChange(ticket.key, event.target.value)
                        }
                        className="mt-1 w-full min-w-0 max-w-full rounded border bg-background px-1 py-0.5 text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
