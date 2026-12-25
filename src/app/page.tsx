import { redirect } from "next/navigation";

// The home address just forwards to the dashboard.
// (Not logged in? The proxy sends you to /login first.)
export default function Home() {
  redirect("/dashboard");
}
