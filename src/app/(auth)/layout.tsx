// Shared layout for /login and /register: a centered card with the logo.
// The "(auth)" folder name in brackets groups these pages without
// adding "/auth" to the URL.

import { Logo } from "@/components/logo";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="mb-8">
        <Logo withText withDescription />
      </div>
      <div className="w-full max-w-md">{children}</div>
    </main>
  );
}
