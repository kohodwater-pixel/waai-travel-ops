"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

export type NavItem = { href: string; label: string; icon: string; badge?: number };
export type NavGroup = { label?: string; items: NavItem[] };

const ICONS: Record<string, ReactNode> = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .6 3.2 2.5 3.5 5.5" /></>,
  inbox: <path d="M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z" />,
  doc: <path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" />,
  plane: <path d="M10.5 21 13 14l7-2.5-.5-2L13 11 10 3H8l1.5 8.5-4.5 1L3 10H1.5l1 4 .5 1h4.5L6 21z" />,
  check: <path d="M4 12.5 9 17.5 20 6.5" />,
  cal: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  money: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></>,
  box: <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9" />,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  mega: <path d="M3 10v4l11 4V6zM14 8h3a4 4 0 0 1 0 8h-3M6 15l1 5h3l-1-4" />,
  chart: <path d="M4 20V10M10 20V4M16 20v-7M21 20H3" />,
  shield: <path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z" />,
  bell: <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" />,
  send: <path d="M3 11.5 21 3l-8.5 18-2-7.5z" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>,
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  layers: <path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5" />,
};

export function Icon({ name, className = "h-[18px] w-[18px]" }: { name: string; className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className}>{ICONS[name] ?? ICONS.list}</svg>;
}

export function Sidebar({ groups, brand }: { groups: NavGroup[]; brand: ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  const list = (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-6">
      {groups.map((g, i) => (
        <div key={i}>
          {g.label && <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-400">{g.label}</div>}
          <ul className="space-y-0.5">
            {g.items.map((it) => (
              <li key={it.href}>
                <Link href={it.href} onClick={() => setOpen(false)}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition ${active(it.href) ? "bg-white/10 font-medium text-white" : "text-ink-300 hover:bg-white/5 hover:text-white"}`}>
                  <Icon name={it.icon} />
                  <span className="flex-1 truncate">{it.label}</span>
                  {!!it.badge && <span className="rounded-full bg-brand-500 px-1.5 text-[11px] font-semibold text-white num">{it.badge}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
  return (
    <>
      <button onClick={() => setOpen(true)} className="no-print fixed top-3 z-40 rounded-xl bg-ink-900 p-2 text-white shadow-lg lg:hidden start-3" aria-label="menu">
        <Icon name="list" />
      </button>
      {open && <div className="fixed inset-0 z-40 bg-ink-900/40 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={`no-print fixed inset-y-0 z-50 flex w-64 flex-col bg-ink-900 transition-transform start-0 ${open ? "translate-x-0" : "max-lg:ltr:-translate-x-full max-lg:rtl:translate-x-full"}`}>
        <div className="px-5 pb-5 pt-6">{brand}</div>
        {list}
      </aside>
    </>
  );
}
