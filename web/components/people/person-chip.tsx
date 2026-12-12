"use client"

// One person as a small card: their picture (or initials in the solid human circle) and name.
// Used wherever people are assigned: reviewers, Person table fields.

import { HumanAvatar } from "@/components/actor-badge"
import { XIcon } from "@/components/icons"
import { cn } from "@/lib/utils"

export type Person = { _id: string; name: string }

export function PersonChip({
  person,
  compact = false,
  onRemove,
  className,
}: {
  person: Person
  /** Smaller, for table cells. */
  compact?: boolean
  /** Shows a remove button. */
  onRemove?: () => void
  className?: string
}) {
  return (
    <span
      data-slot="person-chip"
      data-person-id={person._id}
      className={cn(
        "inline-flex max-w-full min-w-0 items-center rounded-full border bg-card text-foreground",
        compact ? "gap-1 py-0.5 pr-2 pl-0.5 text-xs" : "gap-1.5 py-0.5 pr-2.5 pl-0.5 text-sm",
        onRemove && "pr-1",
        className
      )}
    >
      <HumanAvatar name={person.name} userId={person._id} className={compact ? "size-5 text-[0.6rem]" : undefined} />
      <span data-slot="person-name" className="min-w-0 truncate">{person.name}</span>
      {onRemove ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onRemove()
          }}
          aria-label={`Remove ${person.name}`}
          className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <XIcon className="size-3" aria-hidden="true" />
        </button>
      ) : null}
    </span>
  )
}

/** People by id, in order; an id with no match shows as itself (someone who left, say). */
export function peopleFor(ids: readonly string[], people: readonly Person[]): Person[] {
  return ids.map((id) => people.find((person) => person._id === id) ?? { _id: id, name: id })
}
