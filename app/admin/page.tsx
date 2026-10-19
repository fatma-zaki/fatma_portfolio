import { notFound } from "next/navigation";
import { ProjectsDashboard } from "@/components/admin/ProjectsDashboard";
import { adminEnabled } from "@/lib/admin/auth";

export const dynamic = "force-dynamic";

/** Editor for the Projects section. Access is enforced in middleware.ts. */
export default function AdminPage() {
  if (!adminEnabled()) notFound();
  return <ProjectsDashboard />;
}
