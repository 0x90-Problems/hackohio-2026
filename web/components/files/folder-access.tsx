"use client"

// Who a folder is for: private (people you add), shared (teams you pick, plus people) or open
// (everyone in the organization, view only unless raised). Used when creating a folder (the
// choice is asked every time) and from a folder's Share action. Files service rules:
// docs/f1-folders-plan.md "Folder scopes" in Buc2AgentTerraform.

import { useEffect, useState } from "react"
import { toast } from "sonner"

import { useAuthUser } from "@/components/auth/auth-gate"
import { HumanAvatar } from "@/components/actor-badge"
import { Building2Icon, LockIcon, PlusIcon, UsersIcon, XIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { type Folder, type FolderAccess, type FolderScope, FoldersError, foldersApi, type Grant, type Role } from "@/lib/folders-api"
import { useOrgPeople } from "@/lib/use-org-people"
import { useOrgs } from "@/lib/use-orgs"
import { cn } from "@/lib/utils"

const SCOPE_LABEL: Record<FolderScope | "team", string> = {
  private: "Private",
  shared: "Shared",
  open: "Open",
  inherit: "Same as the folder it's in",
  team: "Your team",
}
const ROLE_LABEL: Record<Role, string> = { viewer: "Can view", editor: "Can edit", manager: "Can manage" }
const ROLES: Role[] = ["viewer", "editor", "manager"]

/** A small label for a folder's scope. Folders that follow the one they're in show nothing. */
export function ScopeBadge({ scope, className }: { scope?: Folder["scope"]; className?: string }) {
  if (!scope || scope === "inherit") return null
  const Icon = scope === "private" ? LockIcon : scope === "shared" ? UsersIcon : Building2Icon
  return (
    <span className={cn("inline-flex items-center gap-1 rounded border px-1", className)} title={describeScope(scope)}>
      <Icon className="size-3" aria-hidden="true" />
      {SCOPE_LABEL[scope]}
    </span>
  )
}

function describeScope(scope: FolderScope | "team", orgName = "your organization") {
  if (scope === "private") return "Only the people added to it"
  if (scope === "shared") return "The teams picked, plus any people added"
  if (scope === "open") return `Everyone in ${orgName}`
  if (scope === "team") return "Everyone on the team that owns it"
  return "Whoever can open the folder it's in"
}

type Form = {
  scope: FolderScope | null
  teams: Record<string, Role>
  people: Record<string, Role>
  // What everyone in the organization can do in an open folder.
  orgRole: Role
}

function formFrom(access: FolderAccess, me: string): Form {
  const form: Form = { scope: access.scope === "team" ? "inherit" : access.scope, teams: {}, people: {}, orgRole: "viewer" }
  for (const grant of access.grants) {
    const [kind, id] = [grant.principal.slice(0, grant.principal.indexOf(":")), grant.principal.slice(grant.principal.indexOf(":") + 1)]
    if (kind === "team") form.teams[id] = grant.role
    else if (kind === "user" && id !== me) form.people[id] = grant.role
    else if (kind === "org") form.orgRole = grant.role
  }
  return form
}

/** The grants a form stands for. You always keep managing what you share. */
function grantsFrom(form: Form, me: string, orgId: string | null): Grant[] {
  if (!form.scope || form.scope === "inherit") return []
  const grants: Grant[] = Object.entries(form.people)
    .filter(([id]) => id !== me)
    .map(([id, role]) => ({ principal: `user:${id}`, role }))
  grants.push({ principal: `user:${me}`, role: "manager" })
  if (form.scope !== "private") grants.push(...Object.entries(form.teams).map(([id, role]) => ({ principal: `team:${id}`, role })))
  if (form.scope === "open" && orgId) grants.push({ principal: `org:${orgId}`, role: form.orgRole })
  return grants
}

/** Why a form can't be saved yet, or null. */
function problemWith(form: Form, orgId: string | null): string | null {
  if (!form.scope) return "Choose who it's for."
  if (form.scope === "shared" && Object.keys(form.teams).length === 0) return "Pick at least one team."
  if (form.scope === "open" && !orgId) return "Open folders need an organization."
  return null
}

export function useDirectory() {
  const orgs = useOrgs()
  const people = useOrgPeople()
  const org = orgs.status === "ready" ? orgs.org : null
  const teams = (org?.teams ?? []).filter((team) => !team.archived)
  return {
    orgId: org?.org_id ?? null,
    orgName: org?.name ?? "your organization",
    currentTeam: orgs.status === "ready" ? (orgs.team?.team_id ?? null) : null,
    teams: teams.map((team) => ({ id: team.team_id, name: team.name })),
    people: people.map((person) => ({ id: person._id, name: person.name })),
  }
}

type Directory = ReturnType<typeof useDirectory>

function AccessFields({
  form,
  onChange,
  directory,
  allowInherit,
  parentName,
  teamDefault,
}: {
  form: Form
  onChange: (form: Form) => void
  directory: Directory
  allowInherit: boolean
  parentName?: string
  // At the top of a team's folders, "the same as above" is that team's default.
  teamDefault?: string
}) {
  const me = useAuthUser()?._id ?? ""
  const choices: { scope: FolderScope; title: string; hint: string; icon: typeof LockIcon }[] = [
    { scope: "private", title: "Private", hint: "Only the people you add", icon: LockIcon },
    { scope: "shared", title: "Shared", hint: "Teams you pick, plus anyone you add", icon: UsersIcon },
    { scope: "open", title: "Open", hint: `Everyone in ${directory.orgName}`, icon: Building2Icon },
  ]
  const pick = (scope: FolderScope) => {
    const next = { ...form, scope }
    // Shared and open start with your own team, so it keeps working in the folder.
    if ((scope === "shared" || scope === "open") && Object.keys(form.teams).length === 0 && directory.currentTeam) {
      next.teams = { [directory.currentTeam]: "editor" }
    }
    onChange(next)
  }
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Who is it for?</legend>
        <div role="radiogroup" aria-label="Who is it for?" className="grid gap-2 sm:grid-cols-3">
          {choices.map(({ scope, title, hint, icon: Icon }) => (
            <button
              key={scope}
              type="button"
              role="radio"
              aria-checked={form.scope === scope}
              disabled={scope === "open" && !directory.orgId}
              onClick={() => pick(scope)}
              className={cn(
                "flex flex-col items-start gap-1 rounded-lg border p-3 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50",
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
        {allowInherit ? (
          <button
            type="button"
            role="radio"
            aria-checked={form.scope === "inherit"}
            onClick={() => onChange({ ...form, scope: "inherit" })}
            className={cn(
              "rounded-lg border p-2 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
              form.scope === "inherit" && "border-foreground bg-muted/60"
            )}
          >
            <span className="font-medium">{teamDefault ? `Everyone on ${teamDefault}` : `Same as ${parentName ? `“${parentName}”` : "the folder it's in"}`}</span>
            <span className="ml-2 text-xs text-muted-foreground">{teamDefault ? "The team's default" : "Whoever can open that folder"}</span>
          </button>
        ) : null}
      </fieldset>

      {form.scope === "open" ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Everyone in {directory.orgName}</span>
          <RoleSelect label={`What everyone in ${directory.orgName} can do`} value={form.orgRole} roles={["viewer", "editor"]} onChange={(orgRole) => onChange({ ...form, orgRole })} />
        </div>
      ) : null}

      {form.scope === "shared" || form.scope === "open" ? (
        <GrantList
          title={form.scope === "open" ? "Teams with more access" : "Teams"}
          addLabel="Add teams"
          options={directory.teams}
          value={form.teams}
          onChange={(teams) => onChange({ ...form, teams })}
          icon="team"
        />
      ) : null}

      {form.scope && form.scope !== "inherit" ? (
        <GrantList
          title={form.scope === "private" ? "People" : "People with their own access"}
          addLabel="Add people"
          options={directory.people.filter((person) => person.id !== me)}
          value={form.people}
          onChange={(people) => onChange({ ...form, people })}
          icon="person"
          footnote="You can always manage folders you share."
        />
      ) : null}
    </div>
  )
}

export function RoleSelect({ label, value, roles = ROLES, onChange }: { label: string; value: Role; roles?: Role[]; onChange: (role: Role) => void }) {
  return (
    <select
      aria-label={label}
      className="h-8 rounded-md border bg-background px-2 text-sm"
      value={value}
      onChange={(event) => onChange(event.target.value as Role)}
    >
      {roles.map((role) => (
        <option key={role} value={role}>
          {ROLE_LABEL[role]}
        </option>
      ))}
    </select>
  )
}

export function GrantList({
  title,
  addLabel,
  options,
  value,
  onChange,
  icon,
  footnote,
}: {
  title: string
  addLabel: string
  options: { id: string; name: string }[]
  value: Record<string, Role>
  onChange: (value: Record<string, Role>) => void
  icon: "team" | "person"
  footnote?: string
}) {
  const nameOf = (id: string) => options.find((option) => option.id === id)?.name ?? id
  const toggle = (id: string) => {
    const next = { ...value }
    if (next[id]) delete next[id]
    else next[id] = "editor"
    onChange(next)
  }
  const chosen = Object.entries(value)
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm">
              <PlusIcon data-icon="inline-start" aria-hidden="true" />
              {addLabel}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 p-1">
            <ul role="group" aria-label={addLabel} className="max-h-64 overflow-y-auto">
              {options.map((option) => (
                <li key={option.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-muted">
                    <Checkbox checked={Boolean(value[option.id])} onCheckedChange={() => toggle(option.id)} aria-label={option.name} />
                    {icon === "person" ? <HumanAvatar name={option.name} userId={option.id} /> : <UsersIcon className="size-4 text-muted-foreground" aria-hidden="true" />}
                    <span className="min-w-0 truncate">{option.name}</span>
                  </label>
                </li>
              ))}
              {options.length === 0 ? <li className="px-2 py-1.5 text-sm text-muted-foreground">Nobody to add yet.</li> : null}
            </ul>
          </PopoverContent>
        </Popover>
      </div>
      {chosen.length === 0 ? (
        <p className="text-sm text-muted-foreground">None yet.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {chosen.map(([id, role]) => (
            <li key={id} className="flex items-center gap-2 px-3 py-2 text-sm">
              {icon === "person" ? <HumanAvatar name={nameOf(id)} userId={id} /> : <UsersIcon className="size-4 text-muted-foreground" aria-hidden="true" />}
              <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
              <RoleSelect label={`What ${nameOf(id)} can do`} value={role} onChange={(next) => onChange({ ...value, [id]: next })} />
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={`Remove ${nameOf(id)}`} onClick={() => toggle(id)}>
                <XIcon aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {footnote ? <p className="text-xs text-muted-foreground">{footnote}</p> : null}
    </section>
  )
}

function explain(error: unknown) {
  return error instanceof FoldersError ? error.message : "Something went wrong. Try again."
}

/** New folder: a name, and who it's for (asked every time). */
export function NewFolderDialog({
  open,
  parentId,
  parentName,
  onClose,
  onCreated,
}: {
  open: boolean
  parentId: string
  // Set inside a folder: "the same as it" is offered too.
  parentName?: string
  onClose: () => void
  onCreated: (folder: Folder) => void
}) {
  const directory = useDirectory()
  const me = useAuthUser()?._id ?? ""
  const [name, setName] = useState("")
  const [form, setForm] = useState<Form>({ scope: null, teams: {}, people: {}, orgRole: "viewer" })
  const [busy, setBusy] = useState(false)
  const [lastOpen, setLastOpen] = useState(open)
  if (open !== lastOpen) {
    setLastOpen(open)
    if (open) {
      setName("")
      setForm({ scope: null, teams: {}, people: {}, orgRole: "viewer" })
    }
  }
  const problem = name.trim() ? problemWith(form, directory.orgId) : "Name the folder."

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (problem || !form.scope) return
    setBusy(true)
    try {
      const created =
        form.scope === "inherit"
          ? await foldersApi.create(parentId, name.trim())
          : await foldersApi.createScoped(parentId, name.trim(), form.scope, grantsFrom(form, me, directory.orgId))
      onCreated(created)
    } catch (error) {
      toast.error("Couldn't create the folder", { description: explain(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>New folder</DialogTitle>
            <DialogDescription>Name it and choose who it&apos;s for. You can change who has access later.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-folder-name">Name</Label>
            <Input id="new-folder-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoFocus />
          </div>
          <AccessFields form={form} onChange={setForm} directory={directory} allowInherit={parentId !== "root"} parentName={parentName} />
          <DialogFooter className="items-center">
            {problem && name.trim() ? <p className="mr-auto text-xs text-muted-foreground">{problem}</p> : null}
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={Boolean(problem) || busy}>
              {busy ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Share: change who a folder, file, document or board is for, and who has been given it.
 * Managers only (people manage what they created). */
export function ShareDialog({ folder, onClose, onSaved }: { folder: Folder; onClose: () => void; onSaved: () => void }) {
  const directory = useDirectory()
  const me = useAuthUser()?._id ?? ""
  const [access, setAccess] = useState<FolderAccess | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    foldersApi.access(folder.id).then(
      (loaded) => {
        if (cancelled) return
        setAccess(loaded)
        setForm(formFrom(loaded, me))
      },
      (failure) => !cancelled && setError(explain(failure))
    )
    return () => {
      cancelled = true
    }
  }, [folder.id, me])

  const problem = form ? problemWith(form, directory.orgId) : null
  async function save() {
    if (!form?.scope || problem) return
    setBusy(true)
    try {
      await foldersApi.setAccess({ id: folder.id, rev: access?.rev ?? folder.rev }, form.scope, grantsFrom(form, me, directory.orgId))
      toast.success(`Updated who can open ${folder.name}`)
      onSaved()
    } catch (failure) {
      const stale = failure instanceof FoldersError && failure.code === "rev_conflict"
      toast.error(stale ? "Someone changed this folder first" : "Couldn't save", { description: stale ? "Close and try again." : explain(failure) })
    } finally {
      setBusy(false)
    }
  }

  const inherited = access && access.scope === "inherit" ? access.effective_scope : null
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Share “{folder.name}”</DialogTitle>
          <DialogDescription>
            {folder.type === "folder"
              ? "Choose who it's for. Everything inside follows it unless set differently."
              : "Choose who it's for, or let it follow the folder it's in."}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : !form ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : (
          <>
            {inherited ? (
              <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
                Now: {SCOPE_LABEL[inherited].toLowerCase()}
                {access?.effective_from ? `, from “${access.effective_from.name}”` : ""}. {describeScope(inherited, directory.orgName)}.
              </p>
            ) : null}
            <AccessFields
              form={form}
              onChange={setForm}
              directory={directory}
              allowInherit
              parentName={access?.effective_from?.name}
              teamDefault={folder.parent_id === "root" && !access?.effective_from ? (access?.team_name ?? "the team") : undefined}
            />
          </>
        )}
        <DialogFooter className="items-center">
          {problem ? <p className="mr-auto text-xs text-muted-foreground">{problem}</p> : null}
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!form || Boolean(problem) || busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
