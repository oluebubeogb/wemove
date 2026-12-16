export const metadata = { title: "Offline" };

export default function OfflinePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="card max-w-md p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-xl font-bold text-brand">W</div>
        <h1 className="text-lg font-semibold">You are offline</h1>
        <p className="muted mt-2">
          Your last approved route and boarding state are kept on this device. Emergency calling and trip details stay accessible.
          Reconnect to book, pay or sync events.
        </p>
        <a href="/" className="mt-4 inline-block rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-fg">Try again</a>
      </div>
    </main>
  );
}
