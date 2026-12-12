"use client"

// The left navigation on project pages: the project's views and its settings. Where else to go stays in the header (its links and the apps menu). Collapses to icons
// on desktop; on phones it opens as a sheet from the header's menu button.

import { usePathname, useRouter } from "next/navigation"

import {
  ActivityIcon,
  CalendarDaysIcon,
  ChartGanttIcon,
  SquareKanbanIcon,
  Table2Icon,
} from "@/components/icons"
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

// Inside a project: its views and its settings.
function ProjectSection({ project, onPick }: { project: Project; onPick: () => void }) {
  const router = useRouter()
  const layout = resolvedProjectLayout(project)
  const view = useProjectView(project.key, layout)
  const { items: settings, dialogs } = useProjectSettings(project, () => router.push("/projects"))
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
      {dialogs}
    </>
  )
}
