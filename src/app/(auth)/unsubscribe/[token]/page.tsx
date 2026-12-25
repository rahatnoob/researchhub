// /unsubscribe/<token> — the link at the bottom of notification emails.
// Opening it changes nothing (mail scanners open links); the button does.
// Mail apps' own "Unsubscribe" button uses POST /api/unsubscribe/<token>.
import { readUnsubscribeToken } from "@/lib/unsubscribe";
import { KIND_LABELS } from "@/lib/notify-prefs";
import { Card } from "@/components/ui";
import { UnsubscribeForm } from "./unsubscribe-form";

export const metadata = { title: "Unsubscribe" };

export default async function UnsubscribePage({ params }: PageProps<"/unsubscribe/[token]">) {
  const { token } = await params;
  const parsed = readUnsubscribeToken(token);
  return (
    <Card padding="p-6 sm:p-8">
      <h1 className="text-xl font-semibold text-slate-900">Unsubscribe</h1>
      {parsed ? (
        <>
          <p className="mt-2 text-sm text-slate-600">
            Stop emails for: <strong>{parsed.type === "digest" ? "the summary email (digest)" : KIND_LABELS[parsed.type].toLowerCase()}</strong>?
          </p>
          <UnsubscribeForm token={token} />
        </>
      ) : (
        <p className="mt-2 text-sm text-slate-600">This unsubscribe link isn&apos;t valid. You can change your email settings on your account page.</p>
      )}
    </Card>
  );
}
