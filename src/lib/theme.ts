// The colour theme: Light / Dark / System, kept in a cookie so the
// SERVER renders the right theme (no flash of the wrong colours on load).
import "server-only";
import { cookies } from "next/headers";

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = "theme";

export async function getTheme(): Promise<Theme> {
  const value = (await cookies()).get(THEME_COOKIE)?.value;
  return THEMES.includes(value as Theme) ? (value as Theme) : "system";
}

// The class for <html>: "dark", or "theme-system" (follows the device's setting)
export function themeClass(theme: Theme) {
  return theme === "dark" ? "dark" : theme === "system" ? "theme-system" : "";
}
