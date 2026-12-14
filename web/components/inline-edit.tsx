"use client"

// Text that reads as text until you choose to change it: the pencil (or clicking the text) turns
// it into an input. Enter or clicking away saves; Esc puts it back. Empty text isn't saved.

import { useState } from "react"

import { PencilIcon } from "@/components/icons"
import { cn } from "@/lib/utils"

export function InlineEdit({
  value,
  onSave,
  label,
  className,
  inputClassName,
  maxLength = 200,
  canEdit = true,
  wrap = false,
}: {
  value: string
  onSave: (next: string) => void
  // What's being edited, for screen readers: "title", "section name".
  label: string
  className?: string
  inputClassName?: string
  maxLength?: number
  canEdit?: boolean
  // Long text wraps onto more lines (a ticket title); otherwise it's cut off with "…" (a column name).
  wrap?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)

  if (!canEdit) return <span className={className}>{value}</span>

  if (editing) {
    const finish = (save: boolean) => {
      setEditing(false)
      const next = draft.trim()
      if (save && next && next !== value) onSave(next)
    }
    return (
      <input
        autoFocus
        aria-label={`Edit ${label}`}
        value={draft}
        maxLength={maxLength}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            finish(true)
          }
          if (event.key === "Escape") {
            // Only the field: a panel or dialog around it stays open.
            event.preventDefault()
            event.stopPropagation()
            finish(false)
          }
        }}
        // Inside draggable cards and columns, typing must not start a drag.
        draggable={false}
        onDragStart={(event) => event.preventDefault()}
        className={cn(
          "w-full min-w-0 rounded-md border bg-background px-1.5 py-0.5 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
          className,
          inputClassName
        )}
      />
    )
  }

  const start = () => {
    setDraft(value)
    setEditing(true)
  }
  return (
    <span className={cn("group/inline inline-flex min-w-0 max-w-full gap-1.5", wrap ? "items-baseline" : "items-center", className)}>
      <button type="button" onClick={start} className={cn("min-w-0 text-left", wrap ? "break-words whitespace-normal" : "truncate")} title="Click to rename">
        {value}
      </button>
      <button
        type="button"
        onClick={start}
        aria-label={`Rename ${label}`}
        className="shrink-0 rounded-sm text-muted-foreground opacity-0 transition-opacity group-hover/inline:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <PencilIcon className="size-[0.7em]" aria-hidden="true" />
      </button>
    </span>
  )
}
