import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { venues } from "@/db/schema";
import { labelFor } from "@/lib/settings";
import { requireTenantPermission } from "@/lib/tenant";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { VenueForm } from "../../venue-form";

export const metadata = { title: "Edit venue" };

export default async function EditVenuePage(props: PageProps<"/t/[slug]/venues/[id]/edit">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantPermission(slug, "manage_venues");
  const [venue] = await db
    .select()
    .from(venues)
    .where(and(eq(venues.id, id), eq(venues.tenantId, ctx.tenant.id)));
  if (!venue) notFound();

  return (
    <>
      <PageHeader
        title="Edit venue"
        description={venue.name}
        actions={
          <Link href={`${ctx.basePath}/venues`} className={textLinkClass}>
            ← All venues
          </Link>
        }
      />
      <Card className="max-w-xl">
        <VenueForm
          tenantSlug={ctx.tenant.slug}
          venue={venue}
          types={ctx.tenant.venueTypes.map((t) => ({ value: t, label: labelFor(t) }))}
        />
      </Card>
    </>
  );
}
