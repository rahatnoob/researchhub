# SLR Studio · Release 3 library and reader pilot

## Research workflow

1. Open **Library**. Search personal citations and accessible group references, or narrow the list by group, private collection, PDF availability and rating. The duplicate filter suggests matches within the current search by DOI or, when absent, normalized title and year. It never merges records.
2. Use **Add personal reference** or **Import from Zotero**. Attach a PDF from personal storage using **Attach personal PDF**. The existing Zotero WebDAV backup remains separate. Each distinct attached file is a version.
3. **Link to review** copies the citation into a group or reuses a matching DOI. A new study starts in exploration as background reading. Linking again reuses that study. To grant PDF access, explicitly select the checkbox for the current version. Return to that personal version to revoke access. Revocation blocks future requests. It cannot recall downloaded data or remove separately published quotations.
4. Open the study from the library or the paper inventory. A study has its own notes and reading position, separate from the original personal citation. Select a passage and check the page and quotation before capturing it. The new-note composer saves a private draft after a short pause. Wait for the saved indicator before leaving. Edits to existing notes require **Save changes**.
5. To publish an observation, open the study reader, review a private note, optionally assign a research question, then select **Share evidence**. Each shared revision retains its original text. The author can withdraw all shared revisions of that note. Personal notes, ratings and drafts are never promoted by linking a reference.

## Storage and rollout

Apply [0034](../drizzle/0034_research_reader.sql) and [0035](../drizzle/0035_private_reader_drafts.sql) in order through the normal migration process before serving this release. Both are additive. Existing reviews need no backfill. Check storage capacity for retained PDFs. Replacing a study PDF preserves the previous file and its version identifier. Removing the current file leaves retained versions intact. Study and review removal also attempt to delete retained files. Files deleted before this upgrade cannot be restored by these migrations.

The reader serves the PDF.js worker from the installed dependency. Verify that the deployment includes the worker and that a signed-in user can render selectable text in a real PDF. Scanned pages require OCR elsewhere. Highlight reconstruction uses a text match on the recorded page and can select the first occurrence of a repeated passage. Historical versions remain independent. No highlights are automatically transferred between versions.

## Zotero pilot

Use a disposable test library for the first live check. Enter the library type, numeric ID, eight-character item key and API key. The application uses the key for one request sequence and does not store it. Imported items remain personal even when they originate in a Zotero group. The remote identity includes the library type, library ID and item key.

- **Read** pulls a top-level citation and up to 25 child notes of up to 8,000 plain-text characters each. Existing private ResearchHub notes do not enter Zotero.
- **Write** applies title and DOI changes and explicitly selected linked note edits after confirmation. Writing a note replaces rich formatting with escaped plain text. Other citation fields are read-only. Check group visibility before writing.
- **Conflicts** use the last synchronized content, current edits and fetched data. Choose the winning value for competing edits. A remote version change during submission rejects the affected write. Reload and retry after a partial failure. Each item is written independently.
- **Next validation** covers live personal and group permissions, read-only keys, concurrent edits, interrupted requests and throttling. Bulk synchronization, creating or deleting remote items, rich-text round trips, background jobs and scheduled retries are outside this pilot.

## Reproducible checks

Run `node --import tsx tests/unit/zotero-item.test.ts` and `TEST_RCLONE=1 npm run test:e2e -- tests/e2e/reader tests/e2e/library tests/e2e/reviews tests/e2e/zotero --workers=2 --timeout=60000`. The latter uses isolated SQLite databases, browser sessions and a test-only Zotero API fixture. The optional connector round trip requires rclone.

## Connected library update · migration 0036

Apply [0036](../drizzle/0036_zotero_connections.sql) before serving this update. It adds a connection per workspace member and three nullable fields on personal references. No prior references are automatically enrolled. Keep the new columns when rolling back the application.

Set `ZOTERO_TOKEN_KEY` to an independent random 32-byte base64 secret. Keep it stable and private. Losing it requires disconnecting and reconnecting. Current credentials are encrypted in the database, including the owner, tenant and Zotero account in the encrypted payload. The WebDAV connector and Google Drive use separate credentials.

To enable sign-in, [register the application](https://www.zotero.org/oauth/apps) with callback `https://researchhub-two-chi.vercel.app/api/zotero/callback` for this production deployment. Configure `ZOTERO_CLIENT_KEY` and `ZOTERO_CLIENT_SECRET` on the server, verify APP_URL and redeploy. The [Zotero authorization flow](https://www.zotero.org/support/dev/web_api/v3/oauth) starts with personal library and note access. Users can opt into writes and groups on Zotero. Without client registration, users can connect with a single private key from [Zotero settings](https://www.zotero.org/settings/keys). Never paste a secret into support chat.

### Using the connection

1. Choose **Library → Connect Zotero**. After authorization, choose a personal or group library. Select a collection, enter an optional search, then press **Search**. Discovery shows up to 500 groups and 500 collections per library. Results are paginated.
2. **Import** copies a citation and accessible child notes into Only me. **Open reader** reopens an existing copy. The original single-item form remains under **Advanced import** when disconnected. Sync an older copy manually from the reader to associate it with your connection.
3. **Sync status** lists linked references. While the Library or Zotero page is visible, automatic refresh checks one due reference on entry and once per minute, waiting at least five minutes between checks of the same reference. It does not run with the browser closed. Changes flow into ResearchHub. No automatic action writes to Zotero. Pause and resume from the connected account panel.
4. For a conflict open the paper, select **Sync with Zotero**, select the affected linked note and compare versions. Select the desired version. Confirm outgoing edits explicitly. Note writes replace formatting with plain text. Deleted remote items are never silently removed from ResearchHub.
5. **Disconnect** deletes the saved credential and stops automatic refresh. Private copies remain. Revoke the key in Zotero settings separately to invalidate it at the provider.

Test authorization using a disposable library before enabling real group writes. The browser suite simulates the authorization redirect, library permissions, API responses, and interruption scenarios. Never send test credentials to the live provider.
