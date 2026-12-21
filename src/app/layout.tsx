import type { Metadata, Viewport } from "next";
import "./globals.css";
import PwaRegister from "@/components/PwaRegister";
import { brandCssVars, getBranding } from "@/lib/config";

export async function generateMetadata(): Promise<Metadata> {
  const b = await getBranding();
  return {
    title: { default: `${b.name} — ${b.tagline}`, template: `%s · ${b.name}` },
    description: `${b.name} is a cashless, security-led, EV-only mobility platform: on-demand rides, same-route shared journeys and verified safety with Smart SOS.`,
    applicationName: b.name,
    manifest: "/manifest.webmanifest",
    appleWebApp: { capable: true, title: b.name, statusBarStyle: "default" },
    icons: { icon: "/icons/icon-192.png", apple: "/icons/icon-192.png" },
  };
}

export async function generateViewport(): Promise<Viewport> {
  return { themeColor: "#0f766e", width: "device-width", initialScale: 1, viewportFit: "cover" };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const branding = await getBranding();
  return (
    <html lang="en">
      <head>
        <style>{`:root{${brandCssVars(branding)}}`}</style>
      </head>
      <body>
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
