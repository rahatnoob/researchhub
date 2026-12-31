import Link from "next/link";
import { Card } from "@/components/ui";
import { demoLoginsEnabled } from "@/lib/demo";
import { LoginForm } from "./login-form";

export const metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  // "?next=/projects" means: after logging in, go back to /projects
  const params = await searchParams;
  const next = params.next;
  // Short notices after other steps (reset done, two-step login ended...)
  const notice =
    params.reset === "1"
      ? "Your password was changed. Log in with the new one."
      : params["two-step"] === "failed"
        ? "Too many wrong codes. Log in again with your password."
        : params.expired === "1"
          ? "That login took too long. Please log in again."
          : null;

  return (
    <>
      <Card padding="p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">Log in to your account</h1>
        <p className="mt-1 text-sm text-slate-600">Welcome back. Enter your details below.</p>
        {notice && (
          <p role="status" className="mt-4 rounded-md bg-indigo-50 px-3 py-2 text-sm text-indigo-800">
            {notice}
          </p>
        )}
        <LoginForm
          next={typeof next === "string" ? next : undefined}
          showDemo={demoLoginsEnabled(process.env.NEXT_PUBLIC_SHOW_DEMO_LOGINS)}
        />
      </Card>
      <p className="mt-6 text-center text-sm text-slate-600">
        New to ResearchHub?{" "}
        <Link
          href={typeof next === "string" && next ? `/register?next=${encodeURIComponent(next)}` : "/register"}
          className="font-medium text-indigo-600 hover:text-indigo-700"
        >
          Create an account
        </Link>
      </p>
    </>
  );
}
