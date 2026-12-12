"use client"

// The left navigation on project pages: the project's views, its settings and the team's other
// boards. Where else to go stays in the header (its links and the apps menu). Collapses to icons
// on desktop; on phones it opens as a sheet from the header's menu button.

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"

import { useState } from "react"
import { Collapsible } from "radix-ui"

import {
  ActivityIcon,
  CalendarDaysIcon,
  ChartGanttIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderKanbanIcon,
  SearchIcon,
  SquareKanbanIcon,
  Table2Icon,
} from "@/components/icons"
import { SearchCombobox } from "@/components/search-combobox"
import {
  projectViewOptions,
  setProjectView,
  useProjectView,
  VIEW_LABELS,
  type ProjectView,
} from "@/components/board/project-views"
import { useProjectSettings } from "@/components/projects/project-actions"
import { useProjects } from "@/components/projects/projects-store"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"
import { resolvedProjectLayout } from "@/lib/templates"
import type { Project } from "@/lib/types"
import { cn } from "@/lib/utils"

const VIEW_ICONS: Record<ProjectView, typeof SquareKanbanIcon> = {
  board: SquareKanbanIcon,
  table: Table2Icon,
  calendar: CalendarDaysIcon,
  timeline: ChartGanttIcon,
  changelog: ActivityIcon,
}

export function AppSidebar() {
  const pathname = usePathname()
  const store = useProjects()
  const { isMobile, setOpenMobile } = useSidebar()
  // On phones the sheet closes once you pick somewhere to go.
  const done = () => isMobile && setOpenMobile(false)
  const projectKey = pathname.match(/^\/projects\/([^/]+)/)?.[1]
  const project = projectKey ? store.projects.find((item) => item.key === decodeURIComponent(projectKey)) : undefined

  return (
    <Sidebar collapsible="icon" aria-label="Project navigation" className="top-14 h-[calc(100svh-3.5rem)]">
      <SidebarContent>{project ? <ProjectSection project={project} onPick={done} /> : null}</SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}

// Inside a project: its views, its settings, and the team's other boards to jump to.
function ProjectSection({ project, onPick }: { project: Project; onPick: () => void }) {
  const router = useRouter()
  const store = useProjects()
  const layout = resolvedProjectLayout(project)
  const view = useProjectView(project.key, layout)
  const { items: settings, dialogs } = useProjectSettings(project, () => router.push("/projects"))
  const boards = store.projects.filter((item) => item.team === project.team && (!item.archived || item.key === project.key))
  const boardHref = `/projects/${project.key}/board`
  const pathname = usePathname()

  return (
    <>
      <SidebarGroup>
        <SidebarGroupLabel className="truncate">{project.name}</SidebarGroupLabel>
        <SidebarMenu aria-label={`${project.name} views`}>
          {projectViewOptions(layout).map((option) => {
            const Icon = VIEW_ICONS[option]
            return (
              <SidebarMenuItem key={option}>
                <SidebarMenuButton
                  isActive={view === option}
                  tooltip={VIEW_LABELS[option]}
                  aria-pressed={view === option}
                  data-view={option}
                  onClick={() => {
                    setProjectView(project.key, option)
                    // From a ticket or the project's start page, go to the board page to see it.
                    if (pathname !== boardHref) router.push(boardHref, { scroll: false })
                    onPick()
                  }}
                >
                  <Icon aria-hidden="true" />
                  <span>{VIEW_LABELS[option]}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>Settings</SidebarGroupLabel>
        <SidebarMenu aria-label={`${project.name} settings`}>
          {settings.map((item) => (
            <SidebarMenuItem key={item.id}>
              <SidebarMenuButton
                tooltip={item.label}
                onClick={() => {
                  onPick()
                  item.onSelect()
                }}
                className={cn(item.destructive && "text-destructive hover:text-destructive")}
              >
                <item.icon aria-hidden="true" />
                <span>{item.label}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroup>
      {boards.length > 1 ? <BoardsGroup project={project} boards={boards} onPick={onPick} /> : null}
      {dialogs}
    </>
  )
}

// Boards shown in the list before the rest are left to the search.
const LISTED_BOARDS = 6

/**
 * The team's boards. A team can have many, so the group folds away (open by default only while
 * the list is short), shows the current board and a few others, and has a search for the rest.
 * Collapsed to icons, it is one button that opens the same search.
 */
function BoardsGroup({ project, boards, onPick }: { project: Project; boards: Project[]; onPick: () => void }) {
  const router = useRouter()
  const [open, setOpen] = useState(boards.length <= LISTED_BOARDS)
  const sorted = [...boards].sort((a, b) => (a.key === project.key ? -1 : b.key === project.key ? 1 : a.name.localeCompare(b.name)))
  const listed = sorted.slice(0, LISTED_BOARDS)
  const hidden = sorted.length - listed.length
  const go = (key: string) => {
    onPick()
    router.push(`/projects/${key}/board`)
  }
  const search = (trigger: React.ReactNode) => (
    <SearchCombobox
      label={`Find a board in ${project.team}`}
      searchPlaceholder="Find a board…"
      emptyText="No board matches."
      trigger={trigger}
      groups={[{ heading: `Boards in ${project.team}`, items: sorted.map((item) => ({
        value: item.key,
        keywords: [item.key, item.name],
        label: (
          <span className="flex min-w-0 items-center gap-2">
            <span className="w-10 shrink-0 font-mono text-[10px] text-muted-foreground">{item.key}</span>
            <span className="truncate">{item.name}</span>
          </span>
        ),
        onSelect: () => go(item.key),
      })) }]}
    />
  )

  return (
    <>
      {/* Collapsed to icons: one button that opens the board search. */}
      <SidebarGroup className="hidden group-data-[collapsible=icon]:flex">
        <SidebarMenu>
          <SidebarMenuItem>
            {search(
              <SidebarMenuButton tooltip={`Boards in ${project.team}`} aria-label={`Find a board in ${project.team}`}>
                <FolderKanbanIcon aria-hidden="true" />
                <span>Boards</span>
              </SidebarMenuButton>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>

      <Collapsible.Root open={open} onOpenChange={setOpen} asChild>
        <SidebarGroup className="group-data-[collapsible=icon]:hidden" data-slot="team-boards">
          <SidebarGroupLabel asChild>
            <Collapsible.Trigger className="flex w-full items-center gap-1 hover:text-sidebar-foreground">
              {open ? <ChevronDownIcon aria-hidden="true" /> : <ChevronRightIcon aria-hidden="true" />}
              <span className="truncate">Boards in {project.team}</span>
              <span className="ml-auto tabular-nums">{boards.length}</span>
            </Collapsible.Trigger>
          </SidebarGroupLabel>
          <Collapsible.Content>
            <div className="px-2 pt-1 pb-2">
              {search(
                <button
                  type="button"
                  className="flex h-8 w-full items-center gap-2 rounded-md border bg-background px-2 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <SearchIcon aria-hidden="true" className="size-3.5" />
                  Find a board…
                </button>
              )}
            </div>
            <SidebarMenu aria-label={`Boards in ${project.team}`}>
              {listed.map((item) => (
                <SidebarMenuItem key={item.key}>
                  <SidebarMenuButton asChild isActive={item.key === project.key} tooltip={item.name}>
                    <Link href={`/projects/${item.key}/board`} onClick={onPick} aria-current={item.key === project.key ? "page" : undefined}>
                      <span className="w-8 shrink-0 font-mono text-[10px] text-muted-foreground">{item.key}</span>
                      <span className="truncate">{item.name}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
            {hidden > 0 ? <p className="px-3 pt-1 text-xs text-muted-foreground">{hidden} more: use Find a board.</p> : null}
          </Collapsible.Content>
        </SidebarGroup>
      </Collapsible.Root>
    </>
  )
}
