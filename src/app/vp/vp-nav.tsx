"use client";

import Link, { useLinkStatus } from "next/link";
import { useSyncExternalStore } from "react";
import { logoutAction } from "@/lib/actions";

/**
 * The VP's own nav rail — same collapsible-icon-rail idiom as
 * @/components/app-shell.tsx (the one every other role uses), built from the
 * same reference video. Retired for this role on 2026-09-26 in favour of a
 * bare one-page shell; reinstated 2026-12-08 at the VP's request once the
 * page grew enough sections to want real navigation between them instead of
 * one long scroll — each item here is its own route under /vp, not a
 * same-page toggle.
 */
export const VP_NAV_ITEMS = [
  { href: "/vp", label: "Overview", key: "overview" as const },
  { href: "/vp/revenue-per-vehicle", label: "Revenue Per Vehicle", key: "revenue-per-vehicle" as const },
  { href: "/vp/incentive-slab", label: "Incentive Slab Targets", key: "incentive-slab" as const },
  { href: "/vp/tkm-targets", label: "TKM Targets — This month", key: "tkm-targets" as const },
  { href: "/vp/tkm-targets-quarterly", label: "TKM Targets — Quarterly", key: "tkm-targets-quarterly" as const },
  { href: "/vp/bay-utilization", label: "Bay Utilization & Profitability", key: "bay-utilization" as const },
];

export type VpNavKey = (typeof VP_NAV_ITEMS)[number]["key"];

function OverviewIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <rect x="2.5" y="2.5" width="6" height="8" rx="1" />
      <rect x="11.5" y="2.5" width="6" height="5" rx="1" />
      <rect x="11.5" y="10.5" width="6" height="7" rx="1" />
      <rect x="2.5" y="13.5" width="6" height="4" rx="1" />
    </svg>
  );
}

function RevenuePerVehicleIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M5 3v6a3 3 0 0 0 3 3h4a3 3 0 0 0 3-3V8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10 12v5" strokeLinecap="round" />
      <circle cx="5" cy="3" r="1.6" />
      <circle cx="15" cy="6" r="1.6" />
      <circle cx="10" cy="17" r="1.6" />
    </svg>
  );
}

function IncentiveSlabIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M3 5.5h9M15.5 5.5h1.5M3 10h5M10.5 10h6.5M3 14.5h9M15.5 14.5h1.5" strokeLinecap="round" />
      <circle cx="12" cy="5.5" r="1.6" />
      <circle cx="7.5" cy="10" r="1.6" />
      <circle cx="12" cy="14.5" r="1.6" />
    </svg>
  );
}

function TkmMonthlyIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <circle cx="10" cy="10" r="7" />
      <circle cx="10" cy="10" r="3.8" />
      <circle cx="10" cy="10" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

function TkmQuarterlyIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <rect x="2.5" y="3.5" width="15" height="13" rx="1.5" />
      <path d="M2.5 7.5h15M7 3.5v13" />
    </svg>
  );
}

function BayUtilizationIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <rect x="2.5" y="10" width="3.5" height="7" rx="0.8" />
      <rect x="8.25" y="6" width="3.5" height="11" rx="0.8" />
      <rect x="14" y="3" width="3.5" height="14" rx="0.8" />
    </svg>
  );
}

const ICONS: Record<VpNavKey, () => React.ReactElement> = {
  overview: OverviewIcon,
  "revenue-per-vehicle": RevenuePerVehicleIcon,
  "incentive-slab": IncentiveSlabIcon,
  "tkm-targets": TkmMonthlyIcon,
  "tkm-targets-quarterly": TkmQuarterlyIcon,
  "bay-utilization": BayUtilizationIcon,
};

/** Same idiom as app-shell.tsx's PanelIcon — a panel with a divider bar. */
function PanelIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <rect x="2.5" y="3.5" width="15" height="13" rx="1.5" />
      <path d="M7.75 3.5v13" />
    </svg>
  );
}

function SignOutIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M8 3.5H4.5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1H8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12.5 13.5 16 10l-3.5-3.5M16 10H7.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const SIDEBAR_STORAGE_KEY = "vp-nav-collapsed";
const SIDEBAR_EVENT = "vp-nav-change";

function subscribeSidebar(onChange: () => void): () => void {
  window.addEventListener(SIDEBAR_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(SIDEBAR_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function useSidebarCollapsed(): [boolean, () => void] {
  const collapsed = useSyncExternalStore(subscribeSidebar, readSidebarCollapsed, () => false);
  const toggle = () => {
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "0" : "1");
    } catch {
      /* private mode / storage blocked — no persistence, but still toggle for this view */
    }
    window.dispatchEvent(new Event(SIDEBAR_EVENT));
  };
  return [collapsed, toggle];
}

function NavPending() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <svg className="ml-auto h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" strokeOpacity="0.25" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function navLink(item: (typeof VP_NAV_ITEMS)[number], current: VpNavKey, compact: boolean, onNavigate: () => void) {
  const Icon = ICONS[item.key];
  const active = current === item.key;
  return (
    <Link
      key={item.key}
      href={item.href}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
      title={compact ? item.label : undefined}
      className={`relative flex items-center rounded-md text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        compact ? "justify-center px-2 py-2" : "gap-2.5 px-3 py-2"
      } ${active ? "bg-accent-soft text-accent-text" : "text-fg-muted hover:bg-surface-2 hover:text-fg"}`}
    >
      <Icon />
      {!compact && item.label}
      {!compact ? <NavPending /> : null}
    </Link>
  );
}

function renderSidebar(current: VpNavKey, compact: boolean, desktop: boolean, toggleCollapsed: () => void, onNavigate: () => void) {
  return (
    <>
      <div className={`flex h-14 shrink-0 items-center border-b border-border-subtle ${compact ? "justify-center px-2" : "gap-2 px-4"}`}>
        {compact ? (
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Open sidebar"
            title="Open sidebar"
            className="rounded-md p-1.5 text-fg-subtle hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <PanelIcon />
          </button>
        ) : (
          <>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent text-xs font-bold text-on-accent">NT</div>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold text-fg">Nippon Toyota</div>
              <div className="truncate text-[11px] text-fg-faint">VP Service</div>
            </div>
            {desktop ? (
              <button
                type="button"
                onClick={toggleCollapsed}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className="ml-auto shrink-0 rounded-md p-1.5 text-fg-faint hover:bg-surface-2 hover:text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <PanelIcon />
              </button>
            ) : null}
          </>
        )}
      </div>

      <nav className={`min-h-0 flex-1 overflow-y-auto space-y-0.5 ${compact ? "p-2" : "p-3"}`}>
        {VP_NAV_ITEMS.map((item) => navLink(item, current, compact, onNavigate))}
      </nav>

      <div className={`shrink-0 border-t border-border-subtle ${compact ? "flex justify-center py-2" : "p-3"}`}>
        <form action={logoutAction}>
          <button
            type="submit"
            title="Sign out"
            aria-label="Sign out"
            className={`flex items-center rounded-md text-fg-faint hover:bg-surface-2 hover:text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              compact ? "justify-center p-1.5" : "w-full gap-2.5 px-3 py-2 text-sm font-medium"
            }`}
          >
            <SignOutIcon />
            {!compact && "Sign out"}
          </button>
        </form>
      </div>
    </>
  );
}

/** The rail itself plus the mobile slide-over. The mobile hamburger trigger
 * lives in VpShell's own header (so it sits inline with the rest of the top
 * bar) and controls `mobileOpen`/`onCloseMobile` here as controlled props. */
export function VpNav({
  current,
  mobileOpen,
  onCloseMobile,
}: {
  current: VpNavKey;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const [collapsed, toggleCollapsed] = useSidebarCollapsed();

  return (
    <>
      <aside
        className={`hidden shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 lg:flex print:!hidden ${
          collapsed ? "w-14" : "w-56"
        }`}
      >
        {renderSidebar(current, collapsed, true, toggleCollapsed, () => {})}
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/50" onClick={onCloseMobile} />
          <aside className="absolute inset-y-0 left-0 flex w-56 flex-col bg-surface shadow-lg">
            {renderSidebar(current, false, false, toggleCollapsed, onCloseMobile)}
          </aside>
        </div>
      ) : null}
    </>
  );
}
