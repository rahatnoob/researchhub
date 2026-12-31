// =============================================================
// CENTRALIZED SLR LAYOUT REVALIDATION
// Ensures persistent review layouts & sidebar progress update live
// after every mutation across all review sub-routes.
// =============================================================

import "server-only";
import { revalidatePath } from "next/cache";

export function refreshReviewLayout(basePath: string, reviewId: string, groupId?: string) {
  revalidatePath(`${basePath}/reviews/${reviewId}`, "layout");
  revalidatePath(`${basePath}/reviews`);
  if (groupId) revalidatePath(`${basePath}/groups/${groupId}`);
}
