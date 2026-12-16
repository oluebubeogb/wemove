import { redirect } from "next/navigation";
import Shell from "@/components/Shell";
import { getAuthUser } from "@/lib/auth";
import { getBranding } from "@/lib/config";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const branding = await getBranding();
  return <Shell user={user} branding={branding}>{children}</Shell>;
}
