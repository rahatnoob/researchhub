// Loaded only by Playwright's Next server. Never pass a test key to a real Zotero library.
const original = globalThis.fetch;
const citation = {
  key: "ABCD2345",
  version: 1,
  data: { title: "Imported article", itemType: "journalArticle", DOI: "10.1234/abc" },
};
const note = {
  key: "NOTE2345",
  version: 2,
  data: { parentItem: citation.key, itemType: "note", note: "<p>Imported note</p>" },
};
const base = "/groups/321/items/";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "www.zotero.org" && url.pathname.startsWith("/oauth/")) {
    const auth = new Headers(init?.headers).get("Authorization") ?? "";
    if (!auth.includes('oauth_consumer_key="fixture-consumer"') || !auth.includes("oauth_signature="))
      return new Response(null, { status: 401 });
    if (url.pathname === "/oauth/request" && auth.includes("oauth_callback="))
      return new Response("oauth_token=test-request&oauth_token_secret=temporary&oauth_callback_confirmed=true");
    if (
      url.pathname === "/oauth/access" &&
      auth.includes('oauth_verifier="approved"') &&
      auth.includes('oauth_token="test-request"')
    )
      return new Response("oauth_token=returned&oauth_token_secret=fixture-connected&userID=4321");
    return new Response(null, { status: 403 });
  }
  if (url.hostname !== "api.zotero.org") return original(input, init);
  const request = new Request(input, init);
  const key = request.headers.get("Zotero-API-Key");
  if (key === "fixture-connected" || key === "fixtureReadOnlyKey123") {
    if (url.pathname === "/keys/current")
      return Response.json({
        userID: 4321,
        username: "Library tester",
        access: {
          user: { library: true, notes: true, write: key === "fixture-connected" },
          groups: { 321: { library: true } },
        },
      });
    if (url.pathname === "/users/4321/groups")
      return Response.json([
        { id: 321, data: { name: "Test lab" } },
        { id: 444, data: { name: "Hidden group" } },
      ]);
    if (url.pathname.endsWith("/collections")) return Response.json([{ key: "COLL1234", data: { name: "Fieldwork" } }]);
    const paper = {
      key: "PAPR2345",
      version: 10,
      data: { itemType: "book", title: "Field observations", creators: [{ lastName: "Palmer" }] },
    };
    if (url.pathname.endsWith("/items/top")) {
      const itemTypes = url.searchParams.getAll("itemType");
      if (itemTypes.length > 1) return new Response("Cannot specify 'itemType' more than once", { status: 400 });
      if (itemTypes[0] !== "-attachment || note || annotation")
        return new Response("Unexpected itemType filter", { status: 400 });
      return Response.json(url.pathname.startsWith("/users/4321/") ? [paper] : []);
    }
    if (url.pathname === "/users/4321/items/PAPR2345/children")
      return Response.json([
        {
          key: "NOTE2346",
          version: 11,
          data: { itemType: "note", parentItem: paper.key, note: "<p>A private annotation</p>" },
        },
      ]);
    if (url.pathname === "/users/4321/items/PAPR2345" && request.method === "GET") return Response.json(paper);
    return new Response(null, { status: 403 });
  }
  if (key !== "fixture" && key !== "fixture-conflict") return new Response(null, { status: 403 });
  if (key === "fixture-conflict" && citation.version === 1) {
    citation.version = 3;
    citation.data.title = "Updated elsewhere";
  }
  if (url.pathname === base + citation.key + "/children") return Response.json([note]);
  const item = [citation, note].find((row) => url.pathname === base + row.key);
  if (!item) return new Response(null, { status: 404 });
  if (request.method === "PATCH") {
    if (request.headers.get("If-Unmodified-Since-Version") !== String(item.version))
      return new Response(null, { status: 412 });
    Object.assign(item.data, await request.json());
    item.version++;
    return new Response(null, { status: 204 });
  }
  return Response.json(item);
};
