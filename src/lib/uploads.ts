// Shared upload rules, used by the upload route, the server actions
// and the upload form. (No secrets here, so the browser may import it.)

export const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB

// Multi-tenant namespaced storage prefixes
export function tenantUploadPrefix(tenantId: string, submissionId: string) {
  return `tenants/${tenantId}/submissions/${submissionId}/`;
}

export function tenantLogoPrefix(tenantId: string) {
  return `tenants/${tenantId}/settings/`;
}

export function tenantStudyPdfPrefix(tenantId: string, reviewId: string) {
  return `tenants/${tenantId}/reviews/${reviewId}/studies/`;
}

// "My Paper (final).PDF" → "my-paper-final", safe to use in a file name
export function safeFileName(name: string) {
  return (
    name
      .replace(/\.pdf$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "manuscript"
  );
}
