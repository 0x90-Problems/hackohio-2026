"use client"

// Pick one or more people: the chosen ones show as person cards; clicking opens a list with a
// checkbox per person (their picture beside the name). Reviewers and Person table fields use it.

import { HumanAvatar } from "@/components/actor-badge"
import { PersonChip, peopleFor, type Person } from "@/components/people/person-chip"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export function PeoplePicker({
  label,
  value,
  people,
  onChange,
  compact = false,
  empty = "—",
  className,
}: {
  label: string
  value: readonly string[]
  people: readonly Person[]
  onChange: (ids: string[]) => void
  /** Table-cell size. */
  compact?: boolean
  /** What shows when nobody is picked. */
  empty?: string
  className?: string
}) {
  const chosen = peopleFor(value, people)
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((item) => item !== id) : [...value, id])
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn(
            "flex min-h-8 w-full min-w-0 flex-wrap items-center gap-1 rounded-md border border-transparent px-1 py-1 text-left text-sm hover:border-border focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
            className
          )}
        >
          {chosen.length === 0 ? <span className="px-1 text-muted-foreground">{empty}</span> : chosen.map((person) => <PersonChip key={person._id} person={person} compact={compact} />)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1">
        <ul role="group" aria-label={label} className="max-h-64 overflow-y-auto">
          {people.map((person) => (
            <li key={person._id}>
              <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-muted">
                <Checkbox checked={value.includes(person._id)} onCheckedChange={() => toggle(person._id)} aria-label={person.name} />
                <HumanAvatar name={person.name} userId={person._id} />
                <span className="min-w-0 truncate">{person.name}</span>
              </label>
            </li>
          ))}
          {people.length === 0 ? <li className="px-2 py-1.5 text-sm text-muted-foreground">No people to pick yet.</li> : null}
        </ul>
        {value.length > 0 ? (
          <Button type="button" variant="ghost" size="sm" className="mt-1 w-full" onClick={() => onChange([])}>
            Clear
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
