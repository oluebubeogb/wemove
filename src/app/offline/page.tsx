import { WifiOff } from "lucide-react";

export const metadata = { title: "Offline" };

export default function OfflinePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="card max-w-md p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-xl font-bold text-brand">W</div>
        <h1 className="flex items-center justify-center gap-2 text-lg font-semibold"><WifiOff className="h-5 w-5 text-brand" /> You are offline</h1>
        <a href="/" className="mt-4 inline-block rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-fg">Try again</a>
      </div>
    </main>
  );
}
