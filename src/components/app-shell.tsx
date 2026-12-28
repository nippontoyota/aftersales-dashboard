"use client";

import Link, { useLinkStatus } from "next/link";
import { useState, useSyncExternalStore } from "react";
import { logoutAction } from "@/lib/actions";
import { AutoRefresh } from "./auto-refresh";
import { AdjustmentAckPopupGate } from "./adjustment-ack-popup-gate";
import { HolidayMergePopupGate } from "./holiday-merge-popup-gate";
import { QueryPopupGate } from "./query-popup-gate";
import { OfferLeaderboardPopupGate } from "./offer-leaderboard-popup-gate";
import { BpFollowUpPopupGate } from "./bp-followup-popup-gate";
import { BpUrgentContactPopupGate } from "./bp-urgent-contact-popup-gate";
import { ThemeToggle } from "./theme-toggle";

// Every branch admin sees the full company-wide dashboard, identical to HQ
// (2026-08-29's "locked to own branch" reversed 2026-08-31, at the user's
// request) — so nothing here is HQ-only any more. What's actually visible
// day-to-day is gated by publish status instead (see dashboard-data.ts),
// not by nav item.
const NAV_ITEMS = [
  // `label` here is a fallback only — AppShell always overrides the dashboard
  // item's label with the `dashboardLabel` prop ("Executive Overview", or the
  // pre-publish "Daily Report" / "Regional Report").
  { href: "/dashboard", label: "Executive Overview", key: "dashboard" as const, requiresDashboard: true, companyWide: false, uploadOnly: false, regionalVisible: false, alwaysVisible: false },
  { href: "/tkm-targets", label: "TKM Targets", key: "tkm-targets" as const, requiresDashboard: true, companyWide: true, uploadOnly: false, regionalVisible: false, alwaysVisible: false },
  // regionalVisible: shown even under slimNav for a regional admin — their
  // own HQ↔Regional query thread, unlike the other company-wide pages which
  // fold into the branch-first dashboard for them.
  { href: "/queries", label: "Queries", key: "queries" as const, requiresDashboard: true, companyWide: true, uploadOnly: false, regionalVisible: true, alwaysVisible: false },
  { href: "/branches", label: "Branch Performance", key: "branches" as const, requiresDashboard: true, companyWide: true, uploadOnly: false, regionalVisible: false, alwaysVisible: false },
  { href: "/reports", label: "Reports", key: "reports" as const, requiresDashboard: true, companyWide: true, uploadOnly: false, regionalVisible: false, alwaysVisible: false },
  // Model-wise (Toyota/Alliance/Lexus revenue split) — hq, regional (own
  // region) and branch (own branch) all see this, so regionalVisible: true
  // unlike Branch Performance/Reports above (2026-11-21, at the user's
  // explicit request).
  { href: "/model-wise", label: "Model-wise", key: "model-wise" as const, requiresDashboard: true, companyWide: true, uploadOnly: false, regionalVisible: true, alwaysVisible: false },
  // Santa's Jackpot offer leaderboard (2026-12-28) — the re-openable full
  // view behind the once-a-day branch popup. HQ-side accounts, branches and regional managers (own navs below).
  { href: "/offer-leaderboard", label: "Offer Leaderboard", key: "offer-leaderboard" as const, requiresDashboard: true, companyWide: true, uploadOnly: false, regionalVisible: true, alwaysVisible: false },
  // alwaysVisible: true — branch admins see their own bills and cancellations
  // regardless of whether the latest date is published (these pages are about
  // their own uploads, not the company-wide dashboard state).
  { href: "/bills", label: "Scrap and Used Oil", key: "bills" as const, requiresDashboard: false, companyWide: false, uploadOnly: false, regionalVisible: false, alwaysVisible: true, hqOnly: false },
  { href: "/cancellations", label: "Cancellations", key: "cancellations" as const, requiresDashboard: true, companyWide: false, uploadOnly: false, regionalVisible: false, alwaysVisible: true, hqOnly: false },
  { href: "/bp-referrals", label: "BP Referrals", key: "bp-referrals" as const, requiresDashboard: false, companyWide: false, uploadOnly: false, regionalVisible: false, alwaysVisible: false, hqOnly: true, branchOnly: false },
  // 3C Referrals (named "Referrals" until 2026-11-27) — branch + HQ
  // (2026-10-22), separate from BP Referrals above: a branch calls its own
  // inactive customers to re-engage them, with its own detailed call-
  // outcome/appointment/RO workflow and payout ledger (reworked 2026-11-27,
  // at the user's request — see src/lib/inactive-referrals/store.ts); HQ
  // gets a full admin dashboard over the same data (see branchOrHqOnly
  // below). See src/app/referrals/.
  { href: "/referrals", label: "3C Referrals", key: "referrals" as const, requiresDashboard: false, companyWide: false, uploadOnly: false, regionalVisible: false, alwaysVisible: false, hqOnly: false, branchOnly: false, branchOrHqOnly: true },
  // AMC due-service reminders (2026-12-05) — read-only for a dealer: which
  // of their own customers' prepaid PM services are due/overdue/at risk of
  // lapsing before the contract expires. Same branchOrHqOnly gate as 3C
  // Referrals above (HQ picks a dealer to view; a branch sees only its
  // own). The call-workflow side of this feature lives in CE Leads
  // (src/app/ce/amc/), not here — this page has nothing to "save".
  { href: "/amc-reminders", label: "AMC Reminders", key: "amc-reminders" as const, requiresDashboard: false, companyWide: false, uploadOnly: false, regionalVisible: false, alwaysVisible: false, hqOnly: false, branchOnly: false, branchOrHqOnly: true },
  { href: "/upload", label: "Upload", key: "upload" as const, requiresDashboard: false, companyWide: false, uploadOnly: true, regionalVisible: false, alwaysVisible: false, hqOnly: false, branchOnly: false },
];

/** The Accounts view (role `accounts`) gets its own single-item nav —
 * branch detail (/accounts/branches) isn't a nav item, reached only by
 * two own pages — Overview (company-wide KPIs) and Branches (the flat,
 * company-wide branchwise table, 2026-11-05 — promoted to a real nav item
 * once /accounts/branches stopped being a per-region drill-down reached only
 * by clicking a region card). See src/app/accounts/*. (The VP Service view
 * and the CEO view, roles `vp_service` and `ceo`, used to have an equivalent
 * single-item nav here too — retired 2026-09-26 and 2026-10-01 respectively,
 * in favour of their own bare shells with no sidebar/nav at all; see
 * src/app/vp/vp-shell.tsx and src/app/ceo/ceo-shell.tsx.) */
const ACCOUNTS_NAV_ITEMS = [
  { href: "/accounts", label: "Overview", key: "accounts" as const },
  { href: "/accounts/branches", label: "Branches", key: "accounts-branches" as const },
];

/** The Central regional manager's own nav (2026-09-26, replacing the single
 * combined "My Region" page) — three of his own pages (My Region, TKM
 * Targets, Set Targets) around the two he shares with every other regional
 * admin (Queries, Bills, Cancellations). North/South still get the generic
 * NAV_ITEMS filtering below; nothing here touches theirs. Set Targets sits
 * last, at the RM's own request — an occasional admin task, not a daily
 * view, so it doesn't crowd the pages he actually looks at day to day. */
const CENTRAL_NAV_ITEMS = [
  { href: "/dashboard", label: "My Region", key: "dashboard" as const },
  { href: "/dashboard/central/tkm-targets", label: "TKM Targets", key: "central-tkm-targets" as const },
  { href: "/dashboard/central/sa-analytics", label: "SA Analytics", key: "central-sa-analytics" as const },
  { href: "/model-wise", label: "Model-wise", key: "model-wise" as const },
  { href: "/offer-leaderboard", label: "Offer Leaderboard", key: "offer-leaderboard" as const },
  { href: "/queries", label: "Queries", key: "queries" as const },
  { href: "/bills", label: "Scrap and Used Oil", key: "bills" as const },
  { href: "/cancellations", label: "Cancellations", key: "cancellations" as const },
  { href: "/bp-referrals", label: "BP Referrals", key: "bp-referrals" as const },
  { href: "/dashboard/central/set-targets", label: "Set Targets", key: "central-set-targets" as const },
];

/** South/North regional managers' own nav (2026-10-20, same shape as
 * Central's — see CENTRAL_NAV_ITEMS, including TKM Targets, generalized the
 * same day to cover any region, not just Central). */
const REGIONAL_RM_NAV_ITEMS = [
  { href: "/dashboard", label: "My Region", key: "dashboard" as const },
  { href: "/dashboard/region/tkm-targets", label: "TKM Targets", key: "region-tkm-targets" as const },
  { href: "/dashboard/region/sa-analytics", label: "SA Analytics", key: "region-sa-analytics" as const },
  { href: "/model-wise", label: "Model-wise", key: "model-wise" as const },
  { href: "/offer-leaderboard", label: "Offer Leaderboard", key: "offer-leaderboard" as const },
  { href: "/queries", label: "Queries", key: "queries" as const },
  { href: "/bills", label: "Scrap and Used Oil", key: "bills" as const },
  { href: "/cancellations", label: "Cancellations", key: "cancellations" as const },
  { href: "/bp-referrals", label: "BP Referrals", key: "bp-referrals" as const },
  { href: "/dashboard/region/set-targets", label: "Set Targets", key: "region-set-targets" as const },
];

/** HQ-only tools, kept apart from the day-to-day nav above — administrative
 * rather than something anyone checks routinely, so they sit as a small
 * link list near the account area at the bottom instead of the main list. */
const UTILITY_NAV_ITEMS = [
  { href: "/ce", label: "CE Leads", key: "ce" as const },
  // HQ-managed reference data (Accessories staff today, more datasets to
  // come) — an HQ admin edits these directly, no code change/redeploy
  // needed when e.g. staff turns over.
  { href: "/data", label: "Data", key: "data" as const },
  // Fallback for uploading a branch's report on their behalf (someone's on
  // leave, an issue on their side) — report type auto-detected, branch
  // always confirmed by hand, never guessed. See /upload-sheet.
  { href: "/upload-sheet", label: "Upload Sheet", key: "upload-sheet" as const },
];

type NavKey =
  | (typeof NAV_ITEMS)[number]["key"]
  | (typeof UTILITY_NAV_ITEMS)[number]["key"]
  | (typeof ACCOUNTS_NAV_ITEMS)[number]["key"]
  | (typeof CENTRAL_NAV_ITEMS)[number]["key"]
  | (typeof REGIONAL_RM_NAV_ITEMS)[number]["key"]
  | "bills"
  | "bp-referrals"
  // Not a visible nav item (no NAV_ITEMS entry) — only here so /billdesk can
  // pass a correct `current` without mis-highlighting an unrelated tab.
  | "billdesk";

function DashboardIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <rect x="2.5" y="2.5" width="6" height="8" rx="1" />
      <rect x="11.5" y="2.5" width="6" height="5" rx="1" />
      <rect x="11.5" y="10.5" width="6" height="7" rx="1" />
      <rect x="2.5" y="13.5" width="6" height="4" rx="1" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M10 12.5V3.5M10 3.5l-3.5 3.5M10 3.5l3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3.5 13.5v1.5a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TkmTargetsIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <circle cx="10" cy="10" r="7" />
      <circle cx="10" cy="10" r="3.8" />
      <circle cx="10" cy="10" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

function SetTargetsIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M3 5.5h9M15.5 5.5h1.5M3 10h5M10.5 10h6.5M3 14.5h9M15.5 14.5h1.5" strokeLinecap="round" />
      <circle cx="12" cy="5.5" r="1.6" />
      <circle cx="7.5" cy="10" r="1.6" />
      <circle cx="12" cy="14.5" r="1.6" />
    </svg>
  );
}

function BranchesIcon() {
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

function ReportsIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M5 3.5h7l3 3v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1z" strokeLinejoin="round" />
      <path d="M7 10h6M7 13h6M7 7h2.5" strokeLinecap="round" />
    </svg>
  );
}

function BillsIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M4 3.5h12a1 1 0 0 1 1 1v12l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5v-12a1 1 0 0 1 1-1z" strokeLinejoin="round" />
      <path d="M7 8h6M7 11h4" strokeLinecap="round" />
    </svg>
  );
}

function CancellationsIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <circle cx="10" cy="10" r="7" />
      <path d="M5.5 5.5l9 9" strokeLinecap="round" />
    </svg>
  );
}

function BpReferralsIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M3.5 12h13M4.5 12 7 7.5h6l2.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2 12h16v2.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V12z" strokeLinejoin="round" />
      <circle cx="6.5" cy="15.5" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="13.5" cy="15.5" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

function ReferralsIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <circle cx="7" cy="6.5" r="2.5" />
      <path d="M2.5 16v-1a4.5 4.5 0 0 1 4.5-4.5h0a4.5 4.5 0 0 1 4.5 4.5v1" strokeLinecap="round" />
      <path d="M13 4.2a2.8 2.8 0 0 1 0 5.1M16 16v-.9a4 4 0 0 0-2.7-3.8" strokeLinecap="round" />
    </svg>
  );
}

function AmcRemindersIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M5 3.5h10v13H5z" />
      <path d="M7.5 7h5M7.5 9.8h5M7.5 12.6h2.5" strokeLinecap="round" />
    </svg>
  );
}

function DataIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <ellipse cx="10" cy="4.5" rx="6" ry="2.2" />
      <path d="M4 4.5v5c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2v-5" strokeLinecap="round" />
      <path d="M4 9.5v5c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2v-5" strokeLinecap="round" />
    </svg>
  );
}

function UploadSheetIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M5 3.5h7l3 3v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1z" strokeLinejoin="round" />
      <path d="M10 8v6M7.3 10.7 10 8l2.7 2.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Sidebar collapse/expand toggle — a panel with a divider bar, same idiom
 * as the reference the user pointed at. */
function PanelIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <rect x="2.5" y="3.5" width="15" height="13" rx="1.5" />
      <path d="M7.75 3.5v13" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M4 4.5h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H8l-3.5 3v-3H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z" strokeLinejoin="round" />
    </svg>
  );
}

function ModelWiseIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M3 12.5 4.3 8a1.5 1.5 0 0 1 1.44-1h8.52a1.5 1.5 0 0 1 1.44 1l1.3 4.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="2.5" y="12.5" width="15" height="3.5" rx="1" />
      <circle cx="6" cy="16" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="14" cy="16" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}

function OfferLeaderboardIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
      <path d="M6 3.5h8v4.5a4 4 0 0 1-8 0V3.5z" strokeLinejoin="round" />
      <path d="M6 5H3.5v1A2.5 2.5 0 0 0 6 8.5M14 5h2.5v1A2.5 2.5 0 0 1 14 8.5M10 12v4M7 16.5h6" strokeLinecap="round" strokeLinejoin="round" />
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

const SIDEBAR_STORAGE_KEY = "nt-sidebar-collapsed";
const SIDEBAR_EVENT = "nt-sidebar-change";

/** Desktop sidebar collapsed-state, backed by localStorage so it survives
 * navigation and stays in sync across tabs. useSyncExternalStore keeps SSR
 * (always expanded) and the client in step without a setState-in-effect. */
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

/** Spinner shown on a nav item while its (dynamic) route loads — the
 * dashboard pages Suspend on a slow query, so a click can otherwise sit with
 * no feedback for a beat. Must render inside a <Link> for useLinkStatus. */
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

const ICONS: Record<NavKey, () => React.ReactElement> = {
  dashboard: DashboardIcon,
  "tkm-targets": TkmTargetsIcon,
  queries: ChatIcon,
  branches: BranchesIcon,
  reports: ReportsIcon,
  bills: BillsIcon,
  // Never actually rendered (no NAV_ITEMS entry for "billdesk") — only
  // present to satisfy this Record's exhaustiveness check.
  billdesk: BillsIcon,
  cancellations: CancellationsIcon,
  "bp-referrals": BpReferralsIcon,
  referrals: ReferralsIcon,
  "amc-reminders": AmcRemindersIcon,
  upload: UploadIcon,
  data: DataIcon,
  "upload-sheet": UploadSheetIcon,
  accounts: DashboardIcon,
  "accounts-branches": BranchesIcon,
  "central-tkm-targets": TkmTargetsIcon,
  "central-set-targets": SetTargetsIcon,
  "central-sa-analytics": BranchesIcon,
  "region-tkm-targets": TkmTargetsIcon,
  "region-set-targets": SetTargetsIcon,
  "region-sa-analytics": BranchesIcon,
  "model-wise": ModelWiseIcon,
  "offer-leaderboard": OfferLeaderboardIcon,
  ce: ChatIcon,
};

export function AppShell({
  current,
  showDashboardLink,
  isHq = false,
  isBpHo = false,
  companyTabs = true,
  canUpload = true,
  accountsNav = false,
  centralNav = false,
  regionalRmNav = false,
  slimNav = false,
  isRegional = false,
  isBranch = false,
  isBpManager = false,
  queriesBadge = 0,
  cancellationsBadge = 0,
  dashboardLabel = "Executive Overview",
  identity,
  children,
}: {
  current: NavKey;
  showDashboardLink: boolean;
  /** Gates the HQ-only "Data"/"Upload Sheet" utility items AND the
   * company-wide Alerts/Branches/Reports nav items — defaults to false so
   * every existing call site (branch admins see neither) doesn't need
   * updating just to opt out. */
  isHq?: boolean;
  /** BP HO (2026-10-29) — folded into the normal AppShell nav alongside the
   * full read-only HQ suite (same scope as hq_viewer) instead of its own
   * bare BpShell, so one account covers both without switching. Only gates
   * the "BP Referrals" nav item itself, never the HQ-only utility tools
   * (Data/Upload Sheet/CE Leads) — those stay `isHq`-only. A plain branch
   * account's own read-only view of the same page (2026-11-16) widens this
   * same gate to `isBranch` too, below. */
  isBpHo?: boolean;
  /** When false, the company-wide tabs (TKM Targets, Alerts, Branches,
   * Reports) are hidden — a branch admin whose latest date isn't published
   * yet only gets Daily Report + Upload. Defaults to true. */
  companyTabs?: boolean;
  /** When false, the Upload nav item is hidden — regional managers never
   * upload. Defaults to true. */
  canUpload?: boolean;
  /** Accounts: replace the whole nav with the single /accounts item (no
   * upload, no company tabs, no HQ utilities). Defaults to false. */
  accountsNav?: boolean;
  /** Central regional manager: replace the whole nav with CENTRAL_NAV_ITEMS
   * (My Region, TKM Targets, Queries, Bills, Cancellations, Set Targets).
   * Defaults to false. */
  centralNav?: boolean;
  /** South/North regional manager: replace the whole nav with
   * REGIONAL_RM_NAV_ITEMS — same shape as centralNav, minus Central's own
   * extra TKM Targets page. Defaults to false. */
  regionalRmNav?: boolean;
  /** Branch / regional accounts: drop the company-wide pages (TKM Targets,
   * Alerts, Branch Performance, Reports) from the sidebar entirely — their
   * content now lives on the branch-first dashboard. Leaves My Branch /
   * My Region + Cancellations + Upload. Defaults to false. */
  slimNav?: boolean;
  /** A regional admin — keeps `regionalVisible` nav items (just Queries)
   * showing even under slimNav. Defaults to false. */
  isRegional?: boolean;
  /** A branch admin — same as `isRegional`, keeps `regionalVisible` nav
   * items (Queries, since 2026-09-26 branches get their own queries too)
   * showing even under slimNav. Defaults to false. */
  isBranch?: boolean;
  /** A BP Manager account using this shell (2026-11-28, at the user's
   * request — BPM used to get its own bare BpShell) — passed alongside
   * `isBranch` (BPM gets the same Dashboard/BP Referrals/slim-nav treatment
   * as a real branch account) but excludes the "3C Referrals" nav item
   * below, which is a separate branch-staff workflow /referrals itself
   * redirects a bp_manager away from. Defaults to false. */
  isBpManager?: boolean;
  /** Count shown as a small badge on the Queries nav item — threads awaiting
   * this viewer's attention. 0 (default) renders no badge. */
  queriesBadge?: number;
  /** Count shown as a small badge on the Cancellations nav item — flagged
   * cancellations awaiting this viewer's own justification action (branch:
   * not yet submitted; regional: awaiting their co-sign; HQ: overdue past
   * the 3-day grace period), so it surfaces even off the Cancellations page
   * itself. See lib/cancellation/pending-justifications.ts. 0 (default)
   * renders no badge. */
  cancellationsBadge?: number;
  /** Label for the /dashboard nav item — "Daily Report" / "Regional Report"
   * for a pre-publish raw view, "Executive Overview" otherwise. */
  dashboardLabel?: string;
  /** e.g. "CO01B branch" or "HQ admin" — shown under the account area at the bottom of the sidebar. */
  identity: string;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  // Desktop-only: collapse the sidebar to an icon rail. Persisted per browser
  // so it survives navigation; SSR always renders it expanded, then the
  // client syncs to the stored value on hydration.
  const [collapsed, toggleCollapsed] = useSidebarCollapsed();

  const items = accountsNav
    ? ACCOUNTS_NAV_ITEMS
    : centralNav
    ? CENTRAL_NAV_ITEMS.map((item) => (item.key === "dashboard" ? { ...item, label: dashboardLabel } : item))
    : regionalRmNav
    ? REGIONAL_RM_NAV_ITEMS.map((item) => (item.key === "dashboard" ? { ...item, label: dashboardLabel } : item))
    : NAV_ITEMS.filter(
        (item) =>
          (!item.requiresDashboard || showDashboardLink) &&
          (item.alwaysVisible || !item.companyWide || (companyTabs && !slimNav) || (item.regionalVisible && (isRegional || isBranch))) &&
          (!item.uploadOnly || canUpload) &&
          (!item.hqOnly || isHq || isBpHo || isBranch) &&
          (!item.branchOnly || isBranch) &&
          (!item.branchOrHqOnly || (isBranch && !isBpManager) || isHq),
      ).map((item) => (item.key === "dashboard" ? { ...item, label: dashboardLabel } : item));
  const utilityItems = isHq && !accountsNav && !centralNav && !regionalRmNav ? UTILITY_NAV_ITEMS : [];

  const navLink = (item: { href: string; label: string; key: NavKey }, compact: boolean) => {
    const Icon = ICONS[item.key];
    const active = current === item.key;
    const badge = item.key === "queries" ? queriesBadge : item.key === "cancellations" ? cancellationsBadge : 0;
    return (
      <Link
        key={item.key}
        href={item.href}
        aria-current={active ? "page" : undefined}
        onClick={() => setMobileOpen(false)}
        title={compact ? (badge > 0 ? `${item.label} (${badge})` : item.label) : undefined}
        className={`relative flex items-center rounded-md text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          compact ? "justify-center px-2 py-2" : "gap-2.5 px-3 py-2"
        } ${active ? "bg-accent-soft text-accent-text" : "text-fg-muted hover:bg-surface-2 hover:text-fg"}`}
      >
        <Icon />
        {compact && badge > 0 ? (
          <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-bad-solid" aria-hidden="true" />
        ) : null}
        {!compact && item.label}
        {!compact && badge > 0 ? (
          <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-bad-solid px-1.5 text-[11px] font-semibold text-on-accent">
            {badge}
          </span>
        ) : null}
        {!compact ? <NavPending /> : null}
      </Link>
    );
  };

  /** `compact` collapses to the icon rail (desktop only). `desktop` gates the
   * collapse/expand toggle so the mobile slide-over never shows it. */
  const renderSidebar = (compact: boolean, desktop: boolean) => (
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
              <div className="truncate text-[11px] text-fg-faint">Aftersales Intelligence</div>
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

      {/* Identity + sign out — always rendered, even in the collapsed icon
       * rail (just as an icon-only button there), so signing out never
       * requires expanding the sidebar first (2026-11-11, at the user's
       * request — this used to live in the top-right header bar, which
       * scrolled out of view along with the rest of the page). */}
      <div className={`shrink-0 border-b border-border-subtle ${compact ? "flex justify-center py-2" : "bg-accent-soft/50 px-4 py-2"}`}>
        {compact ? (
          <form action={logoutAction}>
            <button
              type="submit"
              title="Sign out"
              aria-label="Sign out"
              className="rounded-md p-1.5 text-fg-faint hover:bg-surface-2 hover:text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <SignOutIcon />
            </button>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[9px] font-medium uppercase tracking-[0.14em] text-fg-faint">Signed in as</div>
              <div className="truncate text-sm font-bold text-accent-text">{identity}</div>
            </div>
            <form action={logoutAction}>
              <button
                type="submit"
                className="shrink-0 rounded-md border border-border-strong bg-surface px-2 py-1 text-[11px] font-medium text-fg-muted hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Sign out
              </button>
            </form>
          </div>
        )}
      </div>

      <nav className={`min-h-0 flex-1 overflow-y-auto space-y-0.5 ${compact ? "p-2" : "p-3"}`}>{items.map((item) => navLink(item, compact))}</nav>

      {utilityItems.length > 0 ? (
        <nav className={`space-y-0.5 border-t border-border-subtle ${compact ? "p-2" : "p-3"}`}>
          {utilityItems.map((item) => navLink(item, compact))}
        </nav>
      ) : null}
    </>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-fg">
      <AutoRefresh />
      <QueryPopupGate />
      <HolidayMergePopupGate />
      <OfferLeaderboardPopupGate />
      <AdjustmentAckPopupGate />
      {/* Harmless for every non-bp_manager role — both decide for
       * themselves, server-side, same convention as QueryPopupGate (see
       * bp-followup-popup-gate.tsx's doc comment). Mounted here too
       * (2026-11-28) now that bp_manager uses this shell instead of its own
       * bare BpShell. */}
      <BpFollowUpPopupGate />
      <BpUrgentContactPopupGate />
      {/* Desktop sidebar — collapsible to an icon rail */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 lg:flex print:!hidden ${
          collapsed ? "w-14" : "w-56"
        }`}
      >
        {renderSidebar(collapsed, true)}
      </aside>

      {/* Mobile sidebar (slide-over) — always full, no collapse toggle */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-black/50"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-56 flex-col bg-surface shadow-lg">{renderSidebar(false, false)}</aside>
        </div>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-4 print:hidden">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="rounded-md p-1.5 text-fg-subtle hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent lg:hidden"
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5" aria-hidden="true">
                <path d="M3 5h14M3 10h14M3 15h14" strokeLinecap="round" />
              </svg>
            </button>
            <span className="text-sm font-semibold text-fg lg:hidden">Nippon Toyota</span>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
          </div>
        </header>
        <main className="flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
