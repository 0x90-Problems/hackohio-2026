"use client"

// The left navigation on every signed-in page. One place for where you can go (NutShell's services
// and admin pages) and, inside a project, its views, its settings and the team's other boards.
// Collapses to icons on desktop; on phones it opens as a sheet from the header's menu button.

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"

import {
  ActivityIcon,
  BotIcon,
  Building2Icon,
  CalendarDaysIcon,
  ChartGanttIcon,
  FolderIcon,
  FolderKanbanIcon,
  HouseIcon,
  KeyRoundIcon,
  MessagesSquareIcon,
  PenToolIcon,
  SquareKanbanIcon,
  Table2Icon,
  UsersIcon,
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
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar"
import { resolvedProjectLayout } from "@/lib/templates"
import type { Project } from "@/lib/types"
import { cn } from "@/lib/utils"

type NavItem = { href: string; label: string; icon: typeof HouseIcon; badge?: string; exact?: boolean }

const VIEW_ICONS: Record<ProjectView, typeof HouseIcon> = {
  board: SquareKanbanIcon,
  table: Table2Icon,
  calendar: CalendarDaysIcon,
  timeline: ChartGanttIcon,
  changelog: ActivityIcon,
}

function isActive(pathname: string, item: NavItem) {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`)
}

export function AppSidebar({
  foldersOn,
  chatOn,
  whiteboardOn,
  chatAttention,
}: {
  foldersOn: boolean
  chatOn: boolean
  whiteboardOn: boolean
  chatAttention: number
}) {
  const pathname = usePathname()
  const store = useProjects()
  const { isMobile, setOpenMobile } = useSidebar()
  // On phones the sheet closes once you pick somewhere to go.
  const done = () => isMobile && setOpenMobile(false)

  const services: NavItem[] = [
    { href: "/", label: "Home", icon: HouseIcon, exact: true },
    { href: "/projects", label: "Boards", icon: FolderKanbanIcon },
    ...(foldersOn ? [{ href: "/files", label: "Folders", icon: FolderIcon }] : []),
    ...(chatOn ? [{ href: "/chat", label: "Chat", icon: MessagesSquareIcon, badge: chatAttention ? (chatAttention > 99 ? "99+" : String(chatAttention)) : undefined }] : []),
    ...(whiteboardOn ? [{ href: "/boards", label: "Whiteboards", icon: PenToolIcon }] : []),
  ]
  const admin: NavItem[] = [
    { href: "/teams", label: "Teams", icon: UsersIcon },
    { href: "/organization", label: "Organization", icon: Building2Icon },
    { href: "/agents", label: "Agents", icon: BotIcon },
    { href: "/api", label: "API", icon: KeyRoundIcon },
  ]

  const projectKey = pathname.match(/^\/projects\/([^/]+)/)?.[1]
  const project = projectKey ? store.projects.find((item) => item.key === decodeURIComponent(projectKey)) : undefined

  return (
    <Sidebar collapsible="icon" aria-label="Main navigation" className="top-14 h-[calc(100svh-3.5rem)]">
      <SidebarContent>
        <NavGroup label="NutShell" items={services} pathname={pathname} onPick={done} />
        <NavGroup label="Workspace" items={admin} pathname={pathname} onPick={done} />
        {project ? (
          <>
            <SidebarSeparator />
            <ProjectSection project={project} onPick={done} />
          </>
        ) : null}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}

function NavGroup({ label, items, pathname, onPick }: { label: string; items: NavItem[]; pathname: string; onPick: () => void }) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => (
          <SidebarMenuItem key={item.href}>
            <SidebarMenuButton asChild isActive={isActive(pathname, item)} tooltip={item.label}>
              <Link href={item.href} onClick={onPick} aria-current={isActive(pathname, item) ? "page" : undefined}>
                <item.icon aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            </SidebarMenuButton>
            {item.badge ? <SidebarMenuBadge aria-label={`${item.badge} waiting for you`}>{item.badge}</SidebarMenuBadge> : null}
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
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
      {boards.length > 1 ? (
        // Collapsed to icons, the list would be bare keys; the Boards link above still works.
        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel className="truncate">Boards in {project.team}</SidebarGroupLabel>
          <SidebarMenu aria-label={`Boards in ${project.team}`}>
            {boards.map((item) => (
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
        </SidebarGroup>
      ) : null}
      {dialogs}
    </>
  )
}
