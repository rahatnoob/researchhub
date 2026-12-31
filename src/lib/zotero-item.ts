export function reconcile(base: string, local: string, remote: string, choice?: string) {
  if (local === base || local === remote || choice === "remote") return remote;
  if (remote === base || choice === "local") return local;
  return null;
}
export type Item = {
  key: string;
  version: number;
  data: {
    itemType: string;
    parentItem?: string;
    title?: string;
    DOI?: string;
    date?: string;
    publicationTitle?: string;
    creators?: { name?: string; firstName?: string; lastName?: string }[];
    note?: string;
  };
};
export function zoteroClient(token: string, signal: AbortSignal) {
  return async function request(path: string, patch?: { version: number; data: Record<string, string> }) {
    if (!/^(users|groups)\/[1-9]\d{0,14}\/items\/[A-Z0-9]{8}(\/children\?itemType=note&limit=26)?$/.test(path))
      throw Error("Invalid path");
    const res = await fetch("https://api.zotero.org/" + path, {
      method: patch ? "PATCH" : "GET",
      redirect: "error",
      cache: "no-store",
      signal,
      headers: {
        "Zotero-API-Version": "3",
        "Zotero-API-Key": token,
        ...(patch ? { "Content-Type": "application/json", "If-Unmodified-Since-Version": String(patch.version) } : {}),
      },
      body: patch ? JSON.stringify(patch.data) : undefined,
    });
    if (!res.ok) throw Error(String(res.status));
    if (!patch) return res.json();
  };
}
export function noteText(html: string) {
  return html
    .replace(/<br\s*\/?>|<\/p>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .trim();
}
export function noteHtml(text: string) {
  return (
    "<p>" +
    text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\n", "<br>") +
    "</p>"
  );
}
