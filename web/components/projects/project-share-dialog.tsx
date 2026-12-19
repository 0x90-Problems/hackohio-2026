"use client"

// Who a project is for (NSB-135): its team (as before), private (only who you add) or open (the
// whole organization can view it), plus people and teams given their own access. Managers only;
// the board API makes the same checks.

import { useEffect, useState } from "react"
import { toast } from "sonner"

import { useAuthUser } from "@/components/auth/auth-gate"
import { GrantList, useDirectory } from "@/components/files/folder-access"
import { Building2Icon, LockIcon, UsersIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { loadProjectAccess, saveProjectAccess, type ProjectAccess, type ProjectGrant, type ProjectScope } from "@/lib/board-db"
import type { Project, ProjectRole } from "@/lib/types"
import { cn } from "@/lib/utils"

type Form = { scope: ProjectScope; teams: Record<string, ProjectRole>; people: Record<string, ProjectRole> }

function formFrom(access: ProjectAccess): Form {
  const form: Form = { scope: access.scope, teams: {}, people: {} }
  for (const grant of access.grants) {
    const id = grant.principal.slice(5)
    if (grant.principal.startsWith("team:")) form.teams[id] = grant.role
    else if (grant.principal.startsWith("user:")) form.people[id] = grant.role
  }
  return form
}

function grantsFrom(form: Form): ProjectGrant[] {
  return [
    ...Object.entries(form.teams).map(([id, role]) => ({ principal: `team:${id}`, role })),
    ...Object.entries(form.people).map(([id, role]) => ({ principal: `user:${id}`, role })),
  ]
}

export function ProjectShareDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const directory = useDirectory()
  const me = useAuthUser()?._id ?? ""
  const [access, setAccess] = useState<ProjectAccess | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    loadProjectAccess(project.key).then(
      (loaded) => {
        if (cancelled) return
        setAccess(loaded)
        setForm(formFrom(loaded))
      },
      (caught: Error) => !cancelled && setError(caught.message)
    )
    return () => {
      cancelled = true
    }
  }, [project.key])

  const teamName = access?.team_name || "its team"
  const choices: { scope: ProjectScope; title: string; hint: string; icon: typeof LockIcon }[] = [
    { scope: "team", title: "Team", hint: `Everyone on ${teamName}`, icon: UsersIcon },
    { scope: "private", title: "Private", hint: "Only the people and teams you add", icon: LockIcon },
    { scope: "open", title: "Open", hint: `Everyone in ${directory.orgName} can view`, icon: Building2Icon },
  ]

  async function save() {
    if (!form) return
    setBusy(true)
    try {
      await saveProjectAccess(project.key, { scope: form.scope, grants: grantsFrom(form) })
      toast.success(`Sharing saved for ${project.name}`)
      onClose()
    } catch (caught) {
      toast.error("Couldn't save who it's shared with", { description: caught instanceof Error ? caught.message : undefined })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Share “{project.name}”</DialogTitle>
          <DialogDescription>
            Can view: read tickets and comments. Can edit: also create, move and comment. Can manage: also rename and share.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : !form ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div role="radiogroup" aria-label="Who is it for?" className="grid gap-2 sm:grid-cols-3">
              {choices.map(({ scope, title, hint, icon: Icon }) => (
                <button
                  key={scope}
                  type="button"
                  role="radio"
                  aria-checked={form.scope === scope}
                  onClick={() => setForm({ ...form, scope })}
                  className={cn(
                    "flex flex-col items-start gap-1 rounded-lg border p-3 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                    form.scope === scope && "border-foreground bg-muted/60"
                  )}
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    <Icon className="size-4" aria-hidden="true" />
                    {title}
                  </span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </button>
              ))}
            </div>
            <GrantList
              title="Teams"
              addLabel="Add teams"
              options={directory.teams.filter((team) => team.id !== access?.team_id || form.scope === "private")}
              value={form.teams}
              onChange={(teams) => setForm({ ...form, teams })}
              icon="team"
            />
            <GrantList
              title="People"
              addLabel="Add people"
              options={directory.people.filter((person) => person.id !== me)}
              value={form.people}
              onChange={(people) => setForm({ ...form, people })}
              icon="person"
              footnote={form.scope === "private" ? "You keep managing it when you make it private." : undefined}
            />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={!form || busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
