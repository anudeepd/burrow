import { createFileRoute } from "@tanstack/react-router";
import { ConnectPage } from "~/features/spark/pages/ConnectPage";
import { sparkSearch } from "~/features/spark/data/search";

export const Route = createFileRoute("/apps/$appId/spark/connect")({
  head: ({ params }) => ({ meta: [{ title: `Spark Connect · ${params.appId} · Burrow` }] }),
  validateSearch: sparkSearch,
  component: ConnectPage,
});
