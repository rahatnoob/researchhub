// Saves the Light / Dark / System choice in a cookie (no login needed:
// it's only a display preference and holds nothing secret).
"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { THEME_COOKIE, THEMES } from "@/lib/theme";

export async function setTheme(formData: FormData) {
  const theme = z.enum(THEMES).safeParse(formData.get("theme"));
  if (!theme.success) return;
  (await cookies()).set(THEME_COOKIE, theme.data, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    httpOnly: true, // only the server reads it
  });
  revalidatePath("/", "layout");
}
