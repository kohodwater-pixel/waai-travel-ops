"use client";
export function PrintButton({ label }: { label: string }) {
  return <button onClick={() => window.print()} className="rounded-xl bg-ink-900 px-4 py-2 text-sm text-white">{label}</button>;
}
