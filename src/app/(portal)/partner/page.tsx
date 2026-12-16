import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { many, one } from "@/lib/db";
import PartnerClient from "@/components/PartnerClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Partner" };

export default async function PartnerPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const isAdmin = user.roles.includes("admin");
  const partner = await one<{ id: string; name: string; type: string }>(
    isAdmin ? "SELECT id, name, type FROM partners WHERE active = TRUE ORDER BY created_at LIMIT 1" : "SELECT id, name, type FROM partners WHERE user_id = $1 AND active = TRUE",
    isAdmin ? [] : [user.id]
  );
  const [redemptions, programmes] = await Promise.all([
    partner
      ? many<{ id: string; reference: string; amount_minor: string; status: string; created_at: string; driver_name: string; plate: string; programme_name: string | null; service: string }>(
          `SELECT r.*, u.full_name AS driver_name, v.plate, p.name AS programme_name, 'EV charging' AS service
           FROM redemptions r JOIN users u ON u.id = r.driver_user_id JOIN vehicles v ON v.id = r.vehicle_id
           LEFT JOIN programmes p ON p.id = r.programme_id
           WHERE r.partner_id = $1 ORDER BY r.created_at DESC LIMIT 80`,
          [partner.id]
        )
      : [],
    many<{ id: string; name: string; jurisdiction: string; budget_minor: string; reserved_minor: string; spent_minor: string; active: boolean }>(
      "SELECT id, name, jurisdiction, budget_minor, reserved_minor, spent_minor, active FROM programmes WHERE type = 'driver_incentive' ORDER BY created_at"
    ),
  ]);
  return <PartnerClient partner={partner} redemptions={redemptions} programmes={programmes} />;
}
