// "Print / Save as PDF": the browser's own print dialog (choose "Save as PDF"
// there). The print styles in globals.css hide the sidebar and buttons.
"use client";

import { Button } from "./ui";

export function PrintButton() {
  return (
    <Button type="button" variant="secondary" onClick={() => window.print()} className="print:hidden">
      Print / Save as PDF
    </Button>
  );
}
