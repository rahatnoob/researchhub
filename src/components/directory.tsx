import Link from "next/link";
import { textParam, withParams } from "@/lib/url";

type Params = Record<string, string | string[] | undefined>;
export const pageSize = 25;
export function directoryPage(params: Params) {
  const n = Number(params.page);
  const page = Number.isSafeInteger(n) && n > 0 && n < 10000000 ? n : 1;
  return { page, offset: (page - 1) * pageSize };
}

export function DirectoryControls({
  params,
  path,
  more,
  filters,
  dates = false,
}: {
  params: Params;
  path: string;
  more: boolean;
  filters: [string, string, (string | [string, string])[]][];
  dates?: boolean;
}) {
  const { page } = directoryPage(params);
  const field = "max-w-56 rounded-md border border-slate-300 bg-surface px-2 py-2";
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-sm">
      <form key={withParams(path, params, {})} action={path} className="flex flex-wrap items-center gap-2">
        {["q", "type"].map(
          (k) => textParam(params[k]) && <input key={k} type="hidden" name={k} value={textParam(params[k])} />,
        )}
        {filters.map(([key, label, options]) => (
          <select key={key} name={key} aria-label={label} defaultValue={textParam(params[key])} className={field}>
            <option value="">{label}</option>
            {options.map((opt) => {
              const [value, name] = typeof opt === "string" ? [opt, opt] : opt;
              return (
                <option key={value} value={value}>
                  {name}
                </option>
              );
            })}
          </select>
        ))}
        {dates &&
          ["from", "to"].map((key) => (
            <label key={key}>
              {key === "from" ? "From" : "To"} (UTC){" "}
              <input type="date" name={key} defaultValue={textParam(params[key])} className={field} />
            </label>
          ))}
        <button className="rounded-md bg-indigo-600 px-3 py-2 font-medium text-white">Apply filters</button>
        <a className="text-indigo-700 underline" href={path}>
          Clear
        </a>
      </form>
      {(more || page > 1) && (
        <nav aria-label="Pagination" className="flex gap-3 text-indigo-700">
          {page > 1 && <Link href={withParams(path, params, { page: String(page - 1) })}>← Previous</Link>}
          <span className="text-slate-600">Page {page}</span>
          {more && <Link href={withParams(path, params, { page: String(page + 1) })}>Next →</Link>}
        </nav>
      )}
    </div>
  );
}
