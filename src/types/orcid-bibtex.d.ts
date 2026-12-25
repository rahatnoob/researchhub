// Types for @orcid/bibtex-parse-js (the package ships none)
declare module "@orcid/bibtex-parse-js" {
  export type BibtexEntry = { citationKey: string; entryType: string; entryTags: Record<string, string> };
  export function toJSON(input: string): BibtexEntry[];
  export function toBibtex(entries: BibtexEntry[], compact?: boolean): string;
}
