// =============================================================
// OPENALEX CITATION DISCOVERY (Phase 5 — Guide §7 Step 4)
// Zero API key required. SSRF-hardened like src/lib/crossref.ts:
//   • DOIs strictly validated by normalizeDoi() before calling
//   • OpenAlex IDs strictly validated by /^W\d+$/
//   • ONLY talks to https://api.openalex.org
//   • redirect: "error", 5s timeout, streaming 1.5 MB response cap
//   • OPENALEX_MODE=mock answers deterministically for offline/E2E
// =============================================================

import "server-only";
import { makeCitationKey, normalizeDoi, type ReferenceType } from "./bibtex";
import type { ImportedRecord } from "./ris";

export type CitationDirection = "backward" | "forward";

const MAX_ANSWER_BYTES = 1_500_000;
const OPENALEX_ID = /^W\d+$/;

function contactEmail() {
  const from = process.env.OPENALEX_MAILTO || process.env.CROSSREF_MAILTO || process.env.EMAIL_FROM || "";
  return from.match(/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/)?.[0] ?? null;
}

async function readLimited(res: Response, max: number): Promise<string | null> {
  if (Number(res.headers.get("content-length") ?? 0) > max) return null;
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function reconstructAbstract(inverted: unknown): string | null {
  if (!inverted || typeof inverted !== "object" || Array.isArray(inverted)) return null;
  const words: [number, string][] = [];
  for (const [token, positions] of Object.entries(inverted as Record<string, unknown>)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === "number" && Number.isInteger(pos) && pos >= 0 && pos < 2000) {
        words.push([pos, token]);
      }
    }
  }
  if (words.length === 0) return null;
  words.sort((a, b) => a[0] - b[0]);
  return words
    .map((w) => w[1])
    .join(" ")
    .slice(0, 4000);
}

function mapOpenAlexType(t: unknown): ReferenceType {
  if (t === "proceedings-article") return "inproceedings";
  if (t === "preprint") return "misc";
  if (t === "article") return "article";
  if (t === "book-chapter") return "incollection";
  if (t === "book") return "book";
  if (t === "dissertation") return "phdthesis";
  if (t === "report") return "techreport";
  return "article";
}

function mapWork(work: Record<string, unknown>): ImportedRecord | null {
  const rawTitle =
    typeof work.display_name === "string" ? work.display_name : typeof work.title === "string" ? work.title : "";
  const title = rawTitle
    .replace(/<[^>]+>/g, "")
    .trim()
    .slice(0, 500);
  if (!title) return null;

  const authorships = Array.isArray(work.authorships) ? work.authorships : [];
  const authorNames = authorships
    .slice(0, 50)
    .map((a) => {
      const name = (a as { author?: { display_name?: unknown } })?.author?.display_name;
      return typeof name === "string" ? name.trim() : "";
    })
    .filter(Boolean);
  const authors = authorNames.length > 0 ? authorNames.join(" and ").slice(0, 2000) : null;

  const year =
    typeof work.publication_year === "number" && work.publication_year >= 1900 && work.publication_year <= 2100
      ? work.publication_year
      : null;

  const doi = typeof work.doi === "string" ? normalizeDoi(work.doi) : null;
  const primaryLoc = work.primary_location as
    | { source?: { display_name?: unknown }; landing_page_url?: unknown }
    | undefined;
  const venue = typeof primaryLoc?.source?.display_name === "string" ? primaryLoc.source.display_name.slice(0, 500) : null;
  const biblio = work.biblio as { volume?: unknown; first_page?: unknown; last_page?: unknown } | undefined;
  const volume = typeof biblio?.volume === "string" ? biblio.volume.slice(0, 50) : null;
  const pages =
    typeof biblio?.first_page === "string"
      ? typeof biblio?.last_page === "string" && biblio.last_page !== biblio.first_page
        ? `${biblio.first_page}-${biblio.last_page}`.slice(0, 50)
        : biblio.first_page.slice(0, 50)
      : null;
  const rawUrl = typeof primaryLoc?.landing_page_url === "string" ? primaryLoc.landing_page_url : null;
  const url = doi ? `https://doi.org/${doi}` : rawUrl && /^https:\/\//.test(rawUrl) ? rawUrl.slice(0, 1000) : null;
  const abstract = reconstructAbstract(work.abstract_inverted_index);

  return {
    citationKey: makeCitationKey(authors, year, title),
    entryType: mapOpenAlexType(work.type),
    title,
    authors,
    year,
    venue,
    volume,
    pages,
    doi,
    url,
    bibtexRaw: "",
    abstract,
  };
}

function makeMockRecord(r: Omit<ImportedRecord, "citationKey" | "bibtexRaw">): ImportedRecord {
  return { ...r, citationKey: makeCitationKey(r.authors, r.year, r.title), bibtexRaw: "" };
}

const MOCK_CITATIONS: Record<string, Record<CitationDirection, ImportedRecord[]>> = {
  "10.1109/tro.2018.2853729": {
    backward: [
      makeMockRecord({
        entryType: "article",
        title: "Keyframe-Based Visual-Inertial Odometry Using Nonlinear Optimization",
        authors: "Leutenegger, Stefan and Lynen, Simon and Bosse, Michael and Siegwart, Roland and Furgale, Paul",
        year: 2015,
        venue: "International Journal of Robotics Research",
        volume: "34",
        pages: "314-334",
        doi: "10.1177/0278364914554813",
        url: "https://doi.org/10.1177/0278364914554813",
        abstract: "Classic keyframe-based visual-inertial estimator (intentionally overlaps seeded P003 for dedup).",
      }),
      makeMockRecord({
        entryType: "inproceedings",
        title: "A Multi-State Constraint Kalman Filter for Vision-aided Inertial Navigation",
        authors: "Mourikis, Anastasios I. and Roumeliotis, Stergios I.",
        year: 2007,
        venue: "IEEE International Conference on Robotics and Automation",
        volume: null,
        pages: "3565-3572",
        doi: "10.1109/ROBOT.2007.364024",
        url: "https://doi.org/10.1109/ROBOT.2007.364024",
        abstract: "Foundational MSCKF filter formulation for vision-aided inertial navigation.",
      }),
    ],
    forward: [
      makeMockRecord({
        entryType: "article",
        title: "Lightweight Embedded VIO for Micro-UAVs Under Low Light",
        authors: "Hossain, Farhan and Karim, Nadia",
        year: 2025,
        venue: "IEEE Robotics and Automation Letters",
        volume: "10",
        pages: "210-217",
        doi: "10.1109/LRA.2025.9001001",
        url: "https://doi.org/10.1109/LRA.2025.9001001",
        abstract: "Evaluates accuracy, latency, and onboard power on a Jetson Orin Nano quadrotor.",
      }),
      makeMockRecord({
        entryType: "article",
        title: "Energy-Aware Benchmarking of Aerial Visual-Inertial Odometry",
        authors: "Chen, Wei and Patel, Maya",
        year: 2024,
        venue: "Drones",
        volume: "8",
        pages: "145",
        doi: "10.3390/drones8040145",
        url: "https://doi.org/10.3390/drones8040145",
        abstract: "Measures watts per meter flown across feature-based and direct VIO pipelines.",
      }),
    ],
  },
  "10.1109/tro.2021.3075644": {
    backward: [
      makeMockRecord({
        entryType: "article",
        title: "VINS-Mono: A Robust and Versatile Monocular Visual-Inertial State Estimator",
        authors: "Qin, Tong and Li, Peiliang and Shen, Shaojie",
        year: 2018,
        venue: "IEEE Transactions on Robotics",
        volume: "34",
        pages: "1004-1020",
        doi: "10.1109/TRO.2018.2853729",
        url: "https://doi.org/10.1109/TRO.2018.2853729",
        abstract: "Overlaps seeded P001 for deduplication.",
      }),
    ],
    forward: [
      makeMockRecord({
        entryType: "article",
        title: "Hybrid Learned-Geometric VIO on Resource-Constrained Drones",
        authors: "Sato, Kenji and Roy, Ananya",
        year: 2025,
        venue: "Robotics and Autonomous Systems",
        volume: "182",
        pages: "104800",
        doi: "10.1016/j.robot.2025.104800",
        url: "https://doi.org/10.1016/j.robot.2025.104800",
        abstract: "Compares ORB-SLAM3 against lightweight hybrid VIO during indoor UAV flights.",
      }),
    ],
  },
};

function shortOpenAlexId(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const part = rawUrl.split("/").pop() ?? "";
  return OPENALEX_ID.test(part) ? part : null;
}

async function fetchJson(url: string): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  const mail = contactEmail();
  try {
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        Accept: "application/json",
        "User-Agent": `ResearchHub/1.0${mail ? ` (mailto:${mail})` : ""}`,
      },
      cache: "no-store",
    });
    if (res.status === 404) return { ok: false, error: "Paper not found in OpenAlex for that DOI." };
    if (!res.ok) return { ok: false, error: "OpenAlex didn't answer properly. Try again later." };
    const text = await readLimited(res, MAX_ANSWER_BYTES);
    if (text === null) return { ok: false, error: "OpenAlex response exceeded size limit." };
    return { ok: true, data: JSON.parse(text) as Record<string, unknown> };
  } catch {
    return { ok: false, error: "Couldn't reach OpenAlex. Try again later." };
  }
}

export async function fetchOpenAlexCitations(
  doiInput: string,
  direction: CitationDirection,
  limit = 15,
  page = 1,
  newest = false,
): Promise<{ ok: true; records: ImportedRecord[]; total: number; doi: string } | { ok: false; error: string }> {
  const doi = normalizeDoi(doiInput);
  if (!doi) return { ok: false, error: "Enter a valid DOI like 10.1109/TRO.2018.2853729." };
  const safeLimit = Math.max(1, Math.min(25, Math.floor(limit)));

  if (process.env.OPENALEX_MODE === "mock") {
    const hit = MOCK_CITATIONS[doi.toLowerCase()];
    if (!hit) return { ok: false, error: "No mock citation data found for that DOI." };
    const all = [...hit[direction]];
    if (newest) all.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    return { ok: true, doi, total: all.length, records: all.slice((page - 1) * safeLimit, page * safeLimit) };
  }

  const mail = contactEmail();
  const mailQuery = mail ? `&mailto=${encodeURIComponent(mail)}` : "";
  const workRes = await fetchJson(
    `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}${mail ? `?mailto=${encodeURIComponent(mail)}` : ""}`,
  );
  if (!workRes.ok) return workRes;

  const workId = shortOpenAlexId(workRes.data.id);
  if (!workId) return { ok: false, error: "OpenAlex did not return a valid work ID." };
  const filter = direction === "forward" ? "cites" : "cited_by";
  const sort = newest ? "publication_date" : "cited_by_count";
  const listRes = await fetchJson(
    `https://api.openalex.org/works?filter=${filter}:${workId}&per-page=${safeLimit}&page=${page}&sort=${sort}:desc${mailQuery}`,
  );
  if (!listRes.ok) return listRes;
  const results = Array.isArray(listRes.data.results) ? listRes.data.results : [];
  const records = results.map((item) => mapWork(item as Record<string, unknown>)).filter((r): r is ImportedRecord => !!r);
  return { ok: true, doi, records, total: Number((listRes.data.meta as { count?: number })?.count ?? records.length) };
}
