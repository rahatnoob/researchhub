// Shown instantly while this page's data loads on the server
import { PageSkeleton } from "@/components/ui";

export default function Loading() {
  return <PageSkeleton label="Loading dashboard" cards={4} columns="grid-cols-2 lg:grid-cols-4" />;
}
