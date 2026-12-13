import type { Metadata } from "next"

import { DocumentView } from "@/components/docs/document-view"
import { pageTitle } from "@/lib/brand"

export const metadata: Metadata = {
  title: pageTitle("Document"),
}

export default async function DocumentPage({ params, searchParams }: PageProps<"/docs/[id]">) {
  const { id } = await params
  // In a folder another team shared: that team's workspace.
  const { ws } = await searchParams
  return <DocumentView documentId={id} workspace={typeof ws === "string" ? ws : null} />
}
