import { redirect } from "next/navigation";
import { getAuthUser, hasRole } from "@/lib/auth";
import AdminClient from "@/components/AdminClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin console" };

export default async function AdminPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "admin")) {
    return (
      <div className="card p-8 text-center">
        <h1 className="text-xl font-bold">Admin access required</h1>
        <p className="muted mt-2">Sign in with an administrator account to manage WeMove.</p>
      </div>
    );
  }
  return <AdminClient adminName={user.fullName} adminId={user.id} />;
}
