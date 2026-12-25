// Light / Dark / System buttons. A plain form: works without JavaScript,
// and the server re-renders the page in the chosen theme.
import { setTheme } from "./theme-actions";
import { cn } from "./ui";
import type { Theme } from "@/lib/theme";

const OPTIONS: { value: Theme; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

export function ThemeSwitcher({ current, className }: { current: Theme; className?: string }) {
  return (
    <form action={setTheme} className={cn("flex rounded-md bg-slate-100 p-0.5 text-xs", className)} aria-label="Colour theme">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="submit"
          name="theme"
          value={o.value}
          aria-pressed={current === o.value}
          className={cn(
            "flex-1 rounded px-2 py-1 font-medium",
            current === o.value ? "bg-surface text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900",
          )}
        >
          {o.label}
        </button>
      ))}
    </form>
  );
}
