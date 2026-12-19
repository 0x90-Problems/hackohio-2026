"use client"

// One list of actions for an item, shown two ways: the ⋯ button (ActionsButton) and a right-click
// menu on the item itself (RightClickActions). Define the actions once so both stay the same.

import { type ComponentType, type ReactNode, type SVGProps, useRef } from "react"

import { MoreHorizontalIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export type Action = {
  key: string
  label: string
  icon?: ComponentType<SVGProps<SVGSVGElement>>
  onSelect?: () => void
  destructive?: boolean
  disabled?: boolean
  // A line above this action, to group the ones below it.
  separatorBefore?: boolean
  // A submenu (for example "Move to" with each column).
  items?: Action[]
  // Opens something that takes focus itself (an inline name box). From the ⋯ button it runs once the
  // menu has closed, and focus isn't handed back to the button.
  movesFocus?: boolean
}

type Parts = {
  Item: typeof DropdownMenuItem | typeof ContextMenuItem
  Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator
  Sub: typeof DropdownMenuSub | typeof ContextMenuSub
  SubTrigger: typeof DropdownMenuSubTrigger | typeof ContextMenuSubTrigger
  SubContent: typeof DropdownMenuSubContent | typeof ContextMenuSubContent
}

const DROPDOWN: Parts = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
}
const CONTEXT: Parts = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
}

function Items({ actions, parts, onPick }: { actions: Action[]; parts: Parts; onPick?: (action: Action) => void }) {
  const { Item, Separator, Sub, SubTrigger, SubContent } = parts
  return actions.map((action, index) => {
    const Icon = action.icon
    const separator = action.separatorBefore && index > 0 ? <Separator /> : null
    if (action.items) {
      return (
        <span key={action.key} className="contents">
          {separator}
          <Sub>
            <SubTrigger disabled={action.disabled || action.items.length === 0}>
              {Icon ? <Icon aria-hidden="true" /> : null}
              {action.label}
            </SubTrigger>
            <SubContent>
              <Items actions={action.items} parts={parts} onPick={onPick} />
            </SubContent>
          </Sub>
        </span>
      )
    }
    return (
      <span key={action.key} className="contents">
        {separator}
        <Item
          variant={action.destructive ? "destructive" : undefined}
          disabled={action.disabled}
          onSelect={() => {
            onPick?.(action)
            if (!(onPick && action.movesFocus)) action.onSelect?.()
          }}
        >
          {Icon ? <Icon aria-hidden="true" /> : null}
          {action.label}
        </Item>
      </span>
    )
  })
}

/** The ⋯ button. Nothing renders when there are no actions. */
export function ActionsButton({
  label,
  actions,
  className,
  align = "end",
}: {
  // Names what the actions are for: "Actions for Plans".
  label: string
  actions: Action[]
  className?: string
  align?: "start" | "end"
}) {
  const picked = useRef<Action | null>(null)
  if (actions.length === 0) return null
  return (
    <DropdownMenu onOpenChange={(open) => open && (picked.current = null)}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className={cn("size-8", className)} aria-label={label}>
          <MoreHorizontalIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} onCloseAutoFocus={(event) => {
          const action = picked.current
          if (!action?.movesFocus) return
          event.preventDefault()
          action.onSelect?.()
        }}>
        <Items actions={actions} parts={DROPDOWN} onPick={(action) => (picked.current = action)} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Right-click (or long-press, or the keyboard's menu key) on `children` opens the same actions.
 * `children` must be a single element that takes a ref (it becomes the trigger). With no actions,
 * the browser's own menu stays.
 */
export function RightClickActions({ actions, children }: { actions: Action[]; children: ReactNode }) {
  if (actions.length === 0) return <>{children}</>
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      {/* Don't hand focus back to the item on close: an action that opens a dialog (Rename, Share)
          would see that as clicking away and close it again. */}
      <ContextMenuContent onCloseAutoFocus={(event) => event.preventDefault()}>
        <Items actions={actions} parts={CONTEXT} />
      </ContextMenuContent>
    </ContextMenu>
  )
}
