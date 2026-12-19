import Link from "next/link";
import type { ReactNode, InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { SubmitButton } from "./submit-button";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx("rounded-2xl border border-ink-100 bg-white shadow-[0_1px_2px_rgba(22,26,36,0.04)]", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-ink-100 px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-ink-800">{title}</h2>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={pad ? "p-5" : ""}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone = "ink", href }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ink" | "brand" | "sand" | "green" | "amber"; href?: string }) {
  const tones = { ink: "text-ink-900", brand: "text-brand-600", sand: "text-sand-600", green: "text-emerald-700", amber: "text-amber-600" };
  const body = (
    <div className="rounded-2xl border border-ink-100 bg-white p-4 transition hover:border-ink-200">
      <div className="text-xs font-medium text-ink-500">{label}</div>
      <div className={cx("mt-1.5 text-2xl font-semibold num", tones[tone])}>{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-400">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const BADGE: Record<string, string> = {
  gray: "bg-ink-100 text-ink-700", blue: "bg-sky-50 text-sky-700 ring-sky-100", green: "bg-emerald-50 text-emerald-700",
  amber: "bg-amber-50 text-amber-700", red: "bg-brand-50 text-brand-700", sand: "bg-sand-100 text-sand-600", violet: "bg-violet-50 text-violet-700",
};
export function Badge({ children, tone = "gray" }: { children: ReactNode; tone?: keyof typeof BADGE }) {
  return <span className={cx("inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", BADGE[tone])}>{children}</span>;
}

export function toneFor(status: string | null | undefined): keyof typeof BADGE {
  if (!status) return "gray";
  if (["DONE", "PAID", "CONFIRMED", "TICKETED", "ACCEPTED", "APPROVED", "SENT", "RESOLVED", "PUBLISHED", "WON", "SELECTED"].includes(status)) return "green";
  if (["PENDING_APPROVAL", "PARTIALLY_PAID", "ON_HOLD", "IN_PROGRESS", "ESCALATED", "HIGH", "WARNING"].includes(status)) return "amber";
  if (["REJECTED", "FAILED", "CANCELLED", "VOID", "EXPIRED", "LOST", "URGENT", "BLOCKED", "COMPLAINT", "CRITICAL"].includes(status)) return "red";
  if (["ISSUED", "NEW", "TODO", "OPEN", "ACTIVE", "PENDING"].includes(status)) return "blue";
  if (["DRAFT", "IDEA"].includes(status)) return "sand";
  return "gray";
}

type BtnProps = { children: ReactNode; variant?: "primary" | "secondary" | "ghost" | "danger" | "brand"; size?: "sm" | "md"; className?: string };
const BTN = {
  primary: "bg-ink-900 text-white hover:bg-ink-800",
  brand: "bg-brand-600 text-white hover:bg-brand-700",
  secondary: "bg-white text-ink-800 ring-1 ring-inset ring-ink-200 hover:bg-ink-50",
  ghost: "text-ink-600 hover:bg-ink-100",
  danger: "bg-white text-brand-700 ring-1 ring-inset ring-brand-100 hover:bg-brand-50",
};
export const btnClass = (variant: BtnProps["variant"] = "primary", size: BtnProps["size"] = "md") =>
  cx("inline-flex items-center justify-center gap-1.5 rounded-xl font-medium transition disabled:opacity-50", size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-sm", BTN[variant]);

export function LinkButton({ href, children, variant, size, className }: BtnProps & { href: string }) {
  return <Link href={href} className={cx(btnClass(variant, size), className)}>{children}</Link>;
}

/** A self-contained form with one submit button and optional hidden fields. */
export function ActionForm({ action, hidden, children, label, variant, size, confirm, className }: {
  action: (fd: FormData) => Promise<void>; hidden?: Record<string, string | number | null | undefined>; children?: ReactNode;
  label: ReactNode; variant?: BtnProps["variant"]; size?: BtnProps["size"]; confirm?: string; className?: string;
}) {
  return (
    <form action={action} className={cx("inline-flex flex-wrap items-end gap-2", className)}>
      {Object.entries(hidden ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v ?? ""} />)}
      {children}
      <SubmitButton className={btnClass(variant, size)} confirm={confirm}>{label}</SubmitButton>
    </form>
  );
}

export { SubmitButton };

const inputBase = "rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 outline-none transition placeholder:text-ink-300 focus:border-ink-400 focus:ring-4 focus:ring-ink-100";
/** Full width unless the caller sets its own width. */
const inputCls = (extra?: string) => cx(inputBase, /(^|\s)w-/.test(extra ?? "") ? "" : "w-full", extra);
export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={inputCls(props.className)} />;
}
export function Select({ options, placeholder, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[]; placeholder?: string }) {
  return (
    <select {...props} className={inputCls(cx("pe-8", props.className))}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={3} {...props} className={inputCls(props.className)} />;
}
export function Field({ label, children, hint, className }: { label: ReactNode; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 block text-xs font-medium text-ink-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-400">{hint}</span>}
    </label>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode }) {
  const rows = Array.isArray(children) ? children.flat().filter(Boolean) : children ? [children] : [];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-ink-100 text-start text-xs text-ink-500">
            {head.map((h, i) => <th key={i} className="whitespace-nowrap px-3 py-2.5 text-start font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {rows.length ? children : <tr><td colSpan={head.length} className="px-3 py-10 text-center text-ink-400">{empty ?? "—"}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cx("px-3 py-2.5 align-middle", className)}>{children}</td>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-ink-200 px-4 py-8 text-center text-sm text-ink-400">{children}</div>;
}

export function Flash({ ok, error }: { ok?: string | null; error?: string | null }) {
  if (error) return <div role="alert" className="mb-4 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-brand-700">{error}</div>;
  if (ok) return <div role="status" className="mb-4 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{ok}</div>;
  return null;
}

export function Tabs({ tabs, active }: { tabs: { key: string; label: ReactNode; href: string; count?: number }[]; active: string }) {
  return (
    <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-ink-100">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} className={cx("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition",
          t.key === active ? "border-ink-900 font-semibold text-ink-900" : "border-transparent text-ink-500 hover:text-ink-800")}>
          {t.label}{t.count !== undefined && <span className="ms-1.5 rounded-full bg-ink-100 px-1.5 text-xs text-ink-600 num">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

export function KV({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-ink-500">{k}</dt>
          <dd className="mt-0.5 truncate text-sm text-ink-900">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Collapse({ label, children, open }: { label: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group rounded-2xl border border-ink-100 bg-white">
      <summary className="flex items-center justify-between px-5 py-3.5 text-sm font-semibold text-ink-800">
        {label}<span className="text-ink-400 transition group-open:rotate-45">＋</span>
      </summary>
      <div className="border-t border-ink-100 p-5">{children}</div>
    </details>
  );
}
