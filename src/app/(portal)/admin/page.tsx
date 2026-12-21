import { redirect } from "next/navigation";
import { getAuthUser, hasRole } from "@/lib/auth";
import AdminClient from "@/components/AdminClient";
import { Settings2 } from "lucide-react";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin console" };

export default async function AdminPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "admin")) {
    return (
      <div className="card p-8 text-center">
        <h1 className="flex items-center justify-center gap-2 text-xl font-bold"><Settings2 className="h-5 w-5 text-brand" /> Admin access required</h1>
      </div>
    );
  }
  return <AdminClient adminName={user.fullName} adminId={user.id} />;
}
