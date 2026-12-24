import { SessionBoundary } from "@/components/genie/session-boundary";
import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceShell } from "@/components/genie/workspace";
export const Route = createFileRoute("/genie")({
  head: () => ({
    meta: [
      { title: "Twiggy Genie" },
      { name: "description", content: "Your personal food assistant for six Indian cities." },
      { property: "og:title", content: "Ask Genie | Twiggy Genie" },
      { property: "og:description", content: "Good food. Just ask. Your personal food assistant." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <SessionBoundary>
      <WorkspaceShell />
    </SessionBoundary>
  ),
});
