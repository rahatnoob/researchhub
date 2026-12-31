import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Google Drive privacy" };

export default function GoogleDrivePrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 px-6 py-12">
      <Link href="/" className="text-sm underline">ResearchHub</Link>
      <h1 className="text-3xl font-semibold">Google Drive privacy</h1>
      <p>
        Connecting Google Drive is optional. ResearchHub uses the connection to store and retrieve research files,
        migrate files you select from existing storage, and sync personal Zotero attachments when you enable hosted WebDAV.
      </p>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Data ResearchHub uses</h2>
        <p>
          Google grants per-file access through the Drive permission. ResearchHub receives a Google account identifier
          to reconnect the same account and stores an encrypted refresh token. It records folder and file identifiers,
          file information such as size and checksum, and migration status so it can find and verify stored files.
          Connection and file records may be included in encrypted database backups.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">File access</h2>
        <p>
          ResearchHub applies its personal, group, and workspace access settings when it delivers a file. Approved
          publication can make a PDF available to a wider audience through ResearchHub. The account holder manages
          access to the original file in Google Drive. Hosted Zotero WebDAV uses Cloudflare to carry attachment requests
          between Zotero, ResearchHub, and Google Drive.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Disconnecting and removing files</h2>
        <p>
          Disconnecting Drive removes the saved authorization from the active connection and pauses ResearchHub access
          through that connection. Files in Drive and retained originals from a storage migration stay in their respective
          stores. You can revoke the app’s grant in <a href="https://myaccount.google.com/connections" className="underline">your
          Google Account</a> and manage the files in Google Drive.
        </p>
      </section>
      <p>
        For questions about Google Drive data or its removal, email{" "}
        <a href="mailto:amnahidofficial@gmail.com" className="underline">amnahidofficial@gmail.com</a>.
      </p>
    </main>
  );
}
