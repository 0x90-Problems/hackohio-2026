import type { Metadata } from "next"

import { BoardView } from "@/components/whiteboard/board-view"
import { pageTitle } from "@/lib/brand"

export const metadata: Metadata = {
  title: pageTitle("Whiteboard"),
}

export default async function BoardPage({ params, searchParams }: PageProps<"/boards/[id]">) {
  const { id } = await params
  // In a folder another team shared: that team's workspace.
  const { ws } = await searchParams
  return <BoardView boardId={id} workspace={typeof ws === "string" ? ws : null} />
}
