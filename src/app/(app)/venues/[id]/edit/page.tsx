// EDIT VENUE — admins and supervisors only
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { venues } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { getSettings, labelFor } from "@/lib/settings";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { VenueForm } from "../../venue-form";

export const metadata = { title: "Edit venue" };

export default async function EditVenuePage(props: PageProps<"/venues/[id]/edit">) {
  await requireRole("admin", "supervisor");
  const { id } = await props.params;
  const [venue] = await db.select().from(venues).where(eq(venues.id, id));
  if (!venue) notFound();
  const settings = await getSettings();

  return (
    <>
      <PageHeader
        title="Edit venue"
        description={venue.name}
        actions={
          <Link href="/venues" className={textLinkClass}>
            ← All venues
          </Link>
        }
      />
      <Card className="max-w-xl">
        <VenueForm venue={venue} types={settings.venueTypes.map((t) => ({ value: t, label: labelFor(t) }))} />
      </Card>
    </>
  );
}
