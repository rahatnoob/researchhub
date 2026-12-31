export const MAX_UPLOAD = 95 * 1024 * 1024;
export const DAV_NAME = /^(?:[23456789A-NP-Z]{8}\.(?:zip|prop)|zotero-test-file\.prop)$/;

export type DavEntry = {
  name: string;
  fileId: string;
  size: number;
  updatedAt: string;
};

export function davPath(path: string) {
  if (path === "/dav" || path === "/dav/") return { href: "/dav/" };
  if (path === "/dav/zotero" || path === "/dav/zotero/") return { href: "/dav/zotero/" };
  const name = path.slice("/dav/zotero/".length);
  return path.startsWith("/dav/zotero/") && DAV_NAME.test(name) ? { href: path, name } : null;
}

export function davListing(href: string, entries: DavEntry[], includeCollection: boolean, includeZotero = false) {
  const collection = (path: string) =>
    `<d:response><d:href>${path}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const children = entries.map(({ name, size, updatedAt, fileId }) => {
    const path = "/dav/zotero/" + encodeURIComponent(name);
    const etag = encodeURIComponent(fileId);
    const date = new Date(updatedAt).toUTCString();
    return `<d:response><d:href>${path}</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>${size}</d:getcontentlength><d:getlastmodified>${date}</d:getlastmodified><d:getetag>"${etag}"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${includeCollection ? collection(href) : ""}${includeZotero ? collection("/dav/zotero/") : ""}${children.join("")}</d:multistatus>`;
}
