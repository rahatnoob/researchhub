import { DriveConnectionButton } from "@/components/drive/connect-button";
import { DriveStatus } from "@/components/drive/settings";
import { HostedControls } from "@/components/zotero/hosted-controls";
import { ZoteroStorage } from "@/components/zotero/storage";
import { requireUser } from "@/lib/auth";
import { driveOAuth, personalDrive } from "@/lib/personal-drive";

export default async function Page({ searchParams }: { searchParams: Promise<{ page?: string; drive?: string }> }) {
  const params = await searchParams;
  const user = await requireUser();
  const origin = process.env.ZOTERO_WEBDAV_ORIGIN;
  const enabled = !!driveOAuth();
  const connection = enabled ? await personalDrive(user.id) : null;
  const hostedUrl = origin?.startsWith("https://") ? new URL("/dav/", origin).href : null;

  return (
    <>
      {enabled && (
        <section className="card space-y-3 p-5">
          <h2 className="text-lg font-semibold">Personal Google Drive</h2>
          <DriveStatus value={params.drive} />
          {connection?.sealedToken ? (
            <>
              <p>Drive connected.</p>
              {hostedUrl && (
                <>
                  <p>In Zotero, select WebDAV under file syncing for My Library.</p>
                  <dl>
                    <dt>Server URL</dt><dd><code>{hostedUrl}</code></dd>
                    <dt>Username</dt><dd><code>researchhub</code></dd>
                  </dl>
                  <p>Save the generated password when it appears. It expires after 90 days. Replacing it signs out all your Zotero clients.</p>
                </>
              )}
              <HostedControls hosted={!!hostedUrl} />
            </>
          ) : (
            <DriveConnectionButton scope="individual" />
          )}
        </section>
      )}
      <ZoteroStorage page={Number(params.page)} />
    </>
  );
}
