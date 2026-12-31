# SLR usability audit — Release 1

The audit used the seeded UAV review in Chromium on isolated Playwright databases. It covers transitions between screening modes, phase status and synthesis downloads. The screens below show the same review at a 390-pixel viewport. One paper was included, but the preview contained four records.

| Before | After |
| --- | --- |
| ![Earlier phases marked complete and generic downloads](screenshots/slr-synthesis-before.png) | ![Current phase, visible guidance and draft labels](screenshots/slr-synthesis-after.png) |

## Reproduction and acceptance checks

| Scenario | Observed before | Expected after |
| --- | --- | --- |
| Select a formal record on page two, open Pilot and return to List | All 10 practice cards exposed formal checkboxes. Returning to List reset the page. | No formal checkboxes in Pilot. Mode changes clear bulk selections. List returns to the previous page. |
| Open Focus on page two | The first paper appeared. | Focus opens on paper 26. Moving back one paper and returning to List opens page one. A vote that removes the focused paper advances to its successor. |
| Move to Synthesis while screening is pending | The header showed a check mark for Screening. | Only the declared phase is highlighted. Its explanation is visible without hover. |
| Export an all-record preview | An SVG or CSV could be mistaken for an included-only export. | Buttons and filenames identify the draft scope. Both SVG titles carry it too. VOSviewer retains its expected CSV columns. |
| Export included studies during screening | Download labels did not distinguish interim results. | Pending decisions trigger draft labels. A full text marked as not retrieved is counted separately. |

Run the [regression tests](../tests/e2e/reviews-release1.spec.ts) with `npm run test:e2e -- tests/e2e/reviews-release1.spec.ts` in a dedicated checkout. The test harness creates and cleans its own test databases and upload directories.

## Boundaries

Queue position is component state for the active session. Browser reloads and cross-device resume require the planned preferences work. The draft label reflects screening status, not verification of every protocol or reporting requirement. The full upgrade and impact checks depend on later releases. No production migration is needed for these fixes.
