import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { many, one } from "@/lib/db";
import ProfileClient from "@/components/ProfileClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const [places, row] = await Promise.all([
    many<{ id: string; label: string; address: string; lat: number; lng: number }>("SELECT id, label, address, lat, lng FROM saved_places WHERE user_id = $1 ORDER BY created_at", [user.id]),
    one<{ emergency_contacts: Array<{ name: string; phone: string; relation?: string }> }>("SELECT emergency_contacts FROM users WHERE id = $1", [user.id]),
  ]);
  return <ProfileClient user={user} contacts={row?.emergency_contacts || []} places={places} />;
}
