import { z } from "zod";

export const preferences = z.object({
  mode: z.enum(["Beginner", "Advanced"]),
  density: z.enum(["Automatic", "Compact", "Comfortable"]),
  criteria: z.boolean().optional(),
  queue: z.boolean().optional(),
  collapsed: z.boolean().optional(),
});
export type Preferences = z.infer<typeof preferences>;
export const defaults: Preferences = { mode: "Beginner", density: "Automatic" };

export const destination = z
  .string()
  .max(4096)
  .regex(/^\/(explore|screening|protocol(\/import)?|studies|searches|landscape|synthesis|manuscript|reporting|manage)(\?[^#]*)?$/);
export const fields = z.record(z.string().max(200), z.array(z.string()));
export const draft = z.object({ base: fields, edits: fields, path: destination.or(z.literal("")) });
export type Draft = z.infer<typeof draft>;
export type SavedDraft = Draft & { revision: string };
export const workspaceUpdate = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preferences"), value: preferences.partial() }),
  z.object({ kind: z.literal("resume"), value: destination }),
  z.object({
    kind: z.literal("draft"),
    key: z.string().regex(/^[\w:-]{1,200}$/),
    revision: z.string().nullable(),
    value: draft.nullable(),
  }),
]);
