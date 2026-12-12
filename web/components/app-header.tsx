"use client"

import { useSyncExternalStore } from "react"
import Link from "next/link"
import { useTheme } from "next-themes"
import { LogOutIcon, MoonIcon, SunIcon, UserIcon } from "@/components/icons"

import { clearSession, readSessionExpiry, readSessionUser, subscribeAuth } from "@/lib/board-auth"
import { absoluteTime } from "@/lib/format"
import { Logo } from "@/components/logo"
import { OrgSwitcher } from "@/components/org/org-switcher"
import { multiOrgOn } from "@/lib/org-choice"
import { HumanAvatar } from "@/components/actor-badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SidebarTrigger } from "@/components/ui/sidebar"

// The bar across the top of signed-in pages: the navigation's menu button, the logo, and you.
// Where to go lives in the left navigation (components/app-sidebar.tsx); AppShell decides
// which pages show either.

export function AppHeader() {
  const { resolvedTheme, setTheme } = useTheme()
  const sessionUser = useSyncExternalStore(subscribeAuth, readSessionUser, () => null)
  const sessionEnds = useSyncExternalStore(subscribeAuth, readSessionExpiry, () => null)
  if (!sessionUser) return null

  const name = sessionUser.name
  const detail = sessionUser.role ?? sessionUser.team

  return (
    <header className="sticky top-0 z-20 h-14 border-b bg-background/95 backdrop-blur">
      <div className="flex h-14 items-center gap-3 px-3">
        <SidebarTrigger aria-label="Show or hide navigation" />
        <Link href="/" className="shrink-0 text-foreground">
          <Logo />
        </Link>

        {/* Right: several orgs' org and team switcher, then the current user */}
        <div className="ml-auto flex min-w-0 items-center justify-end gap-1">
          {multiOrgOn() ? <OrgSwitcher /> : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="gap-2" title={name}>
                {/* Avatar only on phones; the menu names you. */}
                <span className="max-w-40 truncate text-sm max-sm:sr-only">{name}</span>
                <HumanAvatar name={name} userId={sessionUser._id} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>
                <div className="font-medium">{name}</div>
                <div className="text-xs font-normal text-muted-foreground">
                  {detail}
                </div>
                {sessionEnds !== null ? (
                  <div className="pt-1 text-xs font-normal text-muted-foreground">
                    Signed in until {absoluteTime(new Date(sessionEnds))}
                  </div>
                ) : null}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/profile">
                  <UserIcon aria-hidden="true" />
                  Your profile
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
              >
                {resolvedTheme === "dark" ? (
                  <SunIcon aria-hidden="true" />
                ) : (
                  <MoonIcon aria-hidden="true" />
                )}
                {resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link
                  href="/login"
                  onClick={() => {
                    clearSession()
                  }}
                >
                  <LogOutIcon aria-hidden="true" />
                  Log out
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  )
}
