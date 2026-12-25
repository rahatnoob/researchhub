// Shown instantly while this page's data loads on the server
import { PageSkeleton } from "@/components/ui";

export default function Loading() {
  return <PageSkeleton label="Loading research groups" cards={4} columns="sm:grid-cols-2" />;
}
