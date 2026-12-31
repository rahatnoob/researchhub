// Node 22+, rclone. Google credentials stay in rclone's configuration.
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import { mkdir, readFile, writeFile, stat, rename } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

process.umask(0o077);
const [cmd = "help", arg, profileArg] = process.argv.slice(2);
const site = new URL(process.env.RESEARCHHUB_URL || "https://researchhub-two-chi.vercel.app");
if (site.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(site.hostname))
  throw Error("ResearchHub requires HTTPS");
const profile = cmd === "share" ? profileArg : cmd === "connect" ? arg : "personal";
const home = process.env.RH_CONNECTOR_HOME || join(homedir(), ".config", "researchhub-zotero");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const configPath = join(home, hash(site.origin + "|" + (profile || "personal")) + ".json");
const remote = process.env.RH_DRIVE || "researchhub:ResearchHub";
const run = promisify(execFile);
async function drive(...args) {
  const env = { ...process.env };
  delete env.RH_KEY;
  const { stdout } = await run("rclone", args, { env, encoding: "buffer", maxBuffer: 129 * 1024 * 1024 });
  return stdout;
}
let key;
async function api(query = "", options = {}) {
  const res = await fetch(new URL("/api/zotero" + query, site), {
    ...options,
    redirect: "error",
    headers: { Authorization: "Bearer " + key },
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok)
    throw Error("ResearchHub " + res.status + " " + ((await res.json().catch(() => null))?.error || "Request failed"));
  return res;
}
async function upload(name, data, part) {
  const digest = hash(data);
  const row = await (await api("", { method: "POST", body: JSON.stringify({ name, size: data.length, digest }) })).json();
  for (let offset = row.received; offset < data.length; offset += part) {
    await api("?id=" + row.id + "&offset=" + offset, { method: "PUT", body: data.subarray(offset, offset + part) });
  }
  return row.id;
}
const allowed = /^([A-Z0-9]{8}\.(zip|prop)|lastsync(\.txt)?)$/;
async function backup(state) {
  const cacheFile = join(home, state.folder + ".cache");
  const cache = JSON.parse(await readFile(cacheFile, "utf8").catch(() => "{}"));
  const complete = new Set(state.entries.filter((e) => e.received === e.size).map((e) => e.id));
  const root = remote + "/" + state.folder + "/personal/zotero";
  const list = JSON.parse(String(await drive("lsjson", root, "--files-only", "--hash-type", "MD5")));
  let saved = 0,
    failed = 0;
  for (const f of list) {
    if (!allowed.test(f.Name) || !f.Size) continue;
    const stamp = f.Hashes?.md5 || f.Hashes?.MD5 || f.ModTime + ":" + f.Size;
    if (cache[f.Name]?.stamp === stamp && complete.has(cache[f.Name].id)) continue;
    try {
      if (f.Size > 95 * 1024 * 1024) throw Error("Exceeds 95 MiB");
      const data = await drive("cat", root + "/" + f.Name);
      if (data.length !== f.Size) throw Error("File changed during transfer");
      cache[f.Name] = { stamp, id: await upload(f.Name, data, state.part) };
      saved++;
    } catch (e) {
      failed++;
      console.error("Backup skipped", f.Name, e.message);
      if (/401|413|429/.test(e.message)) break;
    }
  }
  const tmp = cacheFile + "." + process.pid;
  await writeFile(tmp, JSON.stringify(cache));
  await rename(tmp, cacheFile);
  console.log("Backed up", saved, "new or changed files.");
  if (failed) throw Error("Incomplete backup. Check errors before removing any originals.");
}
async function main() {
  if (cmd === "help") {
    console.log(
      "Commands: connect [profile], serve, backup, restore NEW_DIRECTORY, share PDF GROUP_PROFILE. Read zotero-setup.txt first.",
    );
    return;
  }
  if (profile && !/^[a-zA-Z0-9_-]{1,64}$/.test(profile)) throw Error("Invalid profile name");
  await mkdir(home, { recursive: true, mode: 0o700 });
  const cfg = JSON.parse(await readFile(configPath, "utf8").catch(() => "{}"));
  key = process.env.RH_KEY || cfg.key;
  if (cmd === "connect" && !process.env.RH_KEY) {
    if (!process.stdin.isTTY) throw Error("Use a terminal to paste the key");
    const rl = createInterface({
      input: process.stdin,
      terminal: true,
      output: new Writable({
        write(_c, _e, cb) {
          cb();
        },
      }),
    });
    process.stdout.write("Paste the ResearchHub key (hidden) and press Enter: ");
    try {
      key = (await rl.question("")).trim();
    } finally {
      rl.close();
      console.log();
    }
  }
  if (!key) throw Error("Run connect first.");
  const state = await (await api()).json();
  if (state.group !== Boolean(profile && profile !== "personal"))
    throw Error("Use a personal key for personal storage or a named profile for a group.");
  if (cmd === "connect") {
    await writeFile(configPath, JSON.stringify({ key, password: randomBytes(24).toString("base64url") }), { mode: 0o600 });
    console.log("Connected", site.origin + state.path);
    return;
  }
  const root = remote + "/" + state.folder;
  if (cmd === "share") {
    if (!state.group || !arg) throw Error("Use share PDF GROUP_PROFILE");
    const file = resolve(arg);
    if (!/\.pdf$/i.test(file) || (await stat(file)).size > 95 * 1024 * 1024) throw Error("Choose a PDF up to 95 MiB");
    const data = await readFile(file);
    if (data.subarray(0, 5).toString() !== "%PDF-") throw Error("Invalid PDF");
    const name = basename(file);
    await drive("copyto", file, root + "/groups/" + hash(state.path).slice(0, 20) + "/" + hash(data) + "-" + name);
    const id = await upload(name, data, state.part);
    console.log(site.origin + state.path + "?file=" + id);
    return;
  }
  if (cmd === "restore") {
    if (!arg) throw Error("Choose a new destination directory.");
    await mkdir(arg, { recursive: false });
    const seen = new Set();
    for (const e of state.entries) {
      if (!allowed.test(e.name) || seen.has(e.name) || e.received !== e.size) continue;
      const parts = [];
      for (let i = 0; i * state.part < e.size; i++)
        parts.push(Buffer.from(await (await api("?id=" + e.id + "&part=" + i)).arrayBuffer()));
      const data = Buffer.concat(parts);
      if (data.length !== e.size || hash(data) !== e.digest) throw Error("Integrity check failed for " + e.name);
      await writeFile(join(arg, e.name), data, { flag: "wx" });
      seen.add(e.name);
    }
    console.log("Restored", seen.size, "files. Check matching .zip and .prop files before using them.");
    return;
  }
  if (!["serve", "backup"].includes(cmd)) throw Error("Unknown command");
  await drive("mkdir", root + "/personal/zotero");
  if (cmd === "backup") return backup(state);
  const password = process.env.RH_DAV_PASSWORD || cfg.password;
  if (!password || password.length < 20) throw Error("Reconnect to generate a secure WebDAV password");
  const env = { ...process.env, RCLONE_USER: "zotero", RCLONE_PASS: password };
  delete env.RH_KEY;
  delete env.RH_DAV_PASSWORD;
  const port = Number(process.env.RH_PORT || 8686);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid port");
  const dav = spawn(
    "rclone",
    [
      "serve",
      "webdav",
      root + "/personal",
      "--addr",
      "127.0.0.1:" + port,
      "--dir-cache-time",
      "10s",
      "--vfs-cache-mode",
      "writes",
      "--vfs-write-back",
      "1s",
    ],
    { stdio: "inherit", env },
  );
  const ended = new Promise((resolve, reject) => {
    dav.once("error", reject);
    dav.once("exit", resolve);
  });
  let stopping = false,
    busy = false;
  async function cycle() {
    if (busy) return;
    busy = true;
    try {
      await backup(await (await api()).json());
    } catch (e) {
      console.error("Backup failed:", e.message);
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(cycle, 300000);
  try {
    let ready = false;
    for (let n = 0; n < 40; n++) {
      if (dav.exitCode !== null) break;
      const url = "http://127.0.0.1:" + port + "/zotero/";
      const res = await fetch(url, { method: "OPTIONS", redirect: "error" }).catch(() => null);
      if (res) {
        if (res.status !== 401) throw Error("WebDAV authentication missing or port in use");
        const authorized = await fetch(url, {
          method: "OPTIONS",
          headers: { Authorization: "Basic " + Buffer.from("zotero:" + password).toString("base64") },
          redirect: "error",
        });
        if (!authorized.ok || !authorized.headers.get("dav")) throw Error("WebDAV verification failed");
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ready) throw Error("Cannot start local WebDAV");
    console.log("Zotero WebDAV: http://127.0.0.1:" + port + "/  Username: zotero");
    if (process.stdout.isTTY) console.log("Local WebDAV password:", password);
    void cycle();
    for (const signal of ["SIGTERM", "SIGINT"])
      process.once(signal, () => {
        stopping = true;
        dav.kill("SIGTERM");
      });
    if ((await ended) && !stopping) throw Error("WebDAV stopped unexpectedly");
  } finally {
    clearInterval(timer);
    dav.kill("SIGTERM");
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
