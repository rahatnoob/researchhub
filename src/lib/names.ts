// =============================================================
// NAMES — the rule for a person's name, used by sign-up and by
// "My account". A name is shown to other people (and in emails), so it
// must not carry a link: mail apps turn "evil.com" into something clickable.
// Ordinary dots are fine: "Dr.Khan", "Md. J.R. Smith".
// =============================================================

import { z } from "zod";

// "://", "www." or something ending in a common web ending, like "evil.com"
const LINK = /:\/\/|www\.|[\p{L}\p{N}-]\.(com|net|org|edu|gov|info|biz|io|dev|app|xyz|top|site|online|shop|click|link|live|club|ru|cn)(?![\p{L}\p{N}])/iu;
// Line breaks and other invisible control characters
const LINE_BREAK = /[\p{Cc}\u2028\u2029]/u;

export const PersonNameSchema = z
  .string()
  .trim()
  .min(2, "Name must be at least 2 characters")
  .max(80, "Keep the name under 80 characters")
  .refine((name) => !LINE_BREAK.test(name), "Names can't contain line breaks")
  .refine((name) => !LINK.test(name), "Names can't contain links");
