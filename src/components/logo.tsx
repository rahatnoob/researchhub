// Logo and name for either a specific tenant workspace or the global
// ResearchHub platform brand. Pure server/shared component (no DB query).
import type { Tenant } from "@/db/schema";
import { tenantLogoUrl } from "@/lib/settings";

type TenantBrand = Pick<Tenant, "slug" | "name" | "description" | "logoKey">;

export function Logo({
  tenant,
  withText = false,
  withDescription = false,
}: {
  tenant?: TenantBrand | null;
  withText?: boolean;
  withDescription?: boolean;
}) {
  const name = tenant?.name ?? "ResearchHub";
  const description = tenant?.description ?? null;
  const logo = tenant ? tenantLogoUrl(tenant) : null;

  return (
    <span className="flex min-w-0 items-center gap-2">
      {logo ? (
        // A plain <img>: the logo is tiny, and next/image would need extra config
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="size-9 shrink-0 rounded-lg object-contain" />
      ) : (
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5" aria-hidden>
            <path d="M4 19.5V5a2 2 0 0 1 2-2h12v15H6a2 2 0 0 0-2 2Zm0 0A2 2 0 0 0 6 22h12" />
            <path d="M9 8h5M9 11h3" strokeLinecap="round" />
          </svg>
        </span>
      )}
      {withText && (
        <span className="min-w-0">
          <span data-testid="lab-name" className="block truncate text-lg leading-tight font-semibold text-slate-900">
            {name}
          </span>
          {withDescription && description && (
            <span className="block truncate text-xs text-slate-500">{description}</span>
          )}
        </span>
      )}
    </span>
  );
}
