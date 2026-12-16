import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { many } from "@/lib/db";
import FleetClient from "@/components/FleetClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Fleet & vehicles" };

export default async function FleetPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const isAdmin = user.roles.includes("admin");
  const [vehicles, drivers] = await Promise.all([
    many<{ id: string; plate: string; make: string; model: string; year: number | null; colour: string; capacity: number; ownership_type: string; cooperative_name: string | null; owner_user_id: string; owner_name: string; status: string; inspection_expires_at: string | null; public_identifier: string; active_driver_id: string | null; active_driver_name: string | null; last_inspection_at: string | null }>(
      `SELECT v.*, u.full_name AS owner_name,
              (SELECT fa.driver_user_id FROM fleet_assignments fa WHERE fa.vehicle_id = v.id AND fa.active AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE) ORDER BY fa.from_date DESC LIMIT 1) AS active_driver_id,
              (SELECT u2.full_name FROM fleet_assignments fa JOIN users u2 ON u2.id = fa.driver_user_id WHERE fa.vehicle_id = v.id AND fa.active AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE) ORDER BY fa.from_date DESC LIMIT 1) AS active_driver_name,
              (SELECT max(i.inspected_at) FROM inspections i WHERE i.vehicle_id = v.id) AS last_inspection_at
       FROM vehicles v JOIN users u ON u.id = v.owner_user_id
       WHERE ($1::boolean OR v.owner_user_id = $2)
       ORDER BY v.created_at DESC LIMIT 100`,
      [isAdmin, user.id]
    ),
    many<{ id: string; full_name: string; username: string; status: string; vehicle_plate: string | null }>(
      `SELECT u.id, u.full_name, u.username, dp.status,
              (SELECT v.plate FROM fleet_assignments fa JOIN vehicles v ON v.id = fa.vehicle_id WHERE fa.driver_user_id = u.id AND fa.active AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE) ORDER BY fa.from_date DESC LIMIT 1) AS vehicle_plate
       FROM driver_profiles dp JOIN users u ON u.id = dp.user_id
       WHERE dp.status IN ('approved','pending') ORDER BY dp.status DESC, u.full_name`
    ),
  ]);
  return (
    <FleetClient
      canManage={isAdmin || user.roles.includes("fleet_owner")}
      vehicles={vehicles}
      drivers={drivers}
    />
  );
}
