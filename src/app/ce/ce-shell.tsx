import Link from "next/link";
import { adminIdentityLabel, type AdminAccount } from "@/lib/admin-store";
import { AppShell } from "@/components/app-shell";
import { MidnightRefresh } from "./midnight-refresh";
import { CeSidebarShell } from "./sidebar-shell";
import { sections, type CeSection } from "./nav-config";

export function CeShell({ admin, current, children }: { admin: Extract<AdminAccount, { role: "ce_head" | "ce_agent" | "hq" | "regional" }>; current: CeSection; children: React.ReactNode }) {
  // Regional (2026-12-17, at the user's request — read-only AMC visibility
  // scoped to their own region) gets the same plain AppShell treatment as
  // HQ here, not the full CE sidebar — that sidebar implies the whole CE
  // workspace (leads/MRS/Conquest), which a regional account has no access
  // to; only "amc" ever renders for them (see /ce/amc's own role gate).
  if (admin.role === "hq" || admin.role === "regional") {
    // A regional account only ever has access to the "amc" section (see
    // /ce/amc's own role gate) — showing the other CE sub-tabs would just
    // be dead links for them, so their sub-nav is AMC-only.
    const visibleSections = admin.role === "hq" ? sections : sections.filter((item) => item.key === "amc");
    return (
      <AppShell current="ce" showDashboardLink isHq={admin.role === "hq"} isRegional={admin.role === "regional"} identity={adminIdentityLabel(admin)}>
        <MidnightRefresh />
        <nav className="flex gap-1 overflow-x-auto border-b border-border bg-surface px-4 pb-2 pt-3 sm:px-6" aria-label="CE sections">
          {visibleSections.map((item) => (
            <Link key={item.key} href={item.href} aria-current={current === item.key ? "page" : undefined} className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${current === item.key ? "bg-accent-soft text-accent-text" : "text-fg-muted hover:bg-surface-2"}`}>{item.label}</Link>
          ))}
          {admin.role === "hq" ? <Link href="/ce/archive" aria-current={current === "archive" ? "page" : undefined} className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${current === "archive" ? "bg-accent-soft text-accent-text" : "text-fg-muted hover:bg-surface-2"}`}>Archive</Link> : null}
        </nav>
        {children}
      </AppShell>
    );
  }

  return (
    <CeSidebarShell admin={admin} current={current}>
      <MidnightRefresh />
      {children}
    </CeSidebarShell>
  );
}
