export const MAX_RESEARCH_UPLOAD = 95 * 1024 * 1024;
export const DRIVE_UPLOAD_PART = 3 * 1024 * 1024;

export function isResearchDriveKey(key: string) {
  return /(?:^|\/)drive-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.[a-z0-9]+$/.test(key);
}

export function researchDriveKey(prefix: string, extension: string) {
  return `${prefix}drive-${crypto.randomUUID()}.${extension}`;
}

export function isResearchWorkflowKey(key: string) {
  return /^tenants\/[^/]+\/(?:submissions|tasks|reviews)\//.test(key);
}
