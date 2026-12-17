import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { adminIdentityLabel } from "@/lib/admin-store";
import { getCurrentAdmin } from "@/lib/auth";
import { loadNavState } from "@/lib/dashboard-data";
import { callStatusLabel, formatCeDate, formatCeDateTime } from "@/lib/ce/rules";
import { loadAmcLead, type AmcLeadActivityItem, type AmcLeadDetail, type AmcServiceVisitItem } from "@/lib/amc/store";
import { loadReportHolidaySet } from "@/lib/report-holidays/store";
import { REGIONS } from "@/lib/regions";
import { CeShell } from "../../ce-shell";
import { ContactLink } from "../../contact-link";
import { UpdateForm } from "./update-form";
import { ManualMileageForm } from "./manual-mileage-form";
import { ServiceVisitForm } from "./service-visit-form";

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return <div><dt className="text-[10px] font-semibold uppercase tracking-wide text-fg-faint">{label}</dt><dd className="mt-1 text-sm text-fg">{value || "—"}</dd></div>;
}

function MilestoneBadge({ status, reconciledAt, isOverdueByUsage, pastExpiry }: { status: "pending" | "completed"; reconciledAt: string | null; isOverdueByUsage: boolean; pastExpiry: boolean }) {
  if (status === "completed") {
    return reconciledAt ? (
      <span title="Not marked in the AMC file itself — inferred from a recorded service visit at or past this milestone's KM target." className="rounded-full bg-good-soft px-2 py-0.5 text-[10px] font-semibold text-good">Serviced (our records)</span>
    ) : (
      <span className="rounded-full bg-good-soft px-2 py-0.5 text-[10px] font-semibold text-good">Availed</span>
    );
  }
  if (pastExpiry) return <span className="rounded-full bg-bad-soft px-2 py-0.5 text-[10px] font-semibold text-bad">At risk of lapsing</span>;
  if (isOverdueByUsage) return <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[10px] font-semibold text-warn">Overdue</span>;
  return <span className="rounded-full bg-info-soft px-2 py-0.5 text-[10px] font-semibold text-info">Upcoming</span>;
}

function visitedLabel(visited: AmcServiceVisitItem["visited"]): string {
  if (visited === "came_in") return "Came in to us";
  if (visited === "went_elsewhere") return "Went elsewhere";
  return "Confirmed — didn't go";
}

function ServiceVisitHistory({ visits }: { visits: AmcServiceVisitItem[] }) {
  if (visits.length === 0) return <p className="mt-3 text-xs text-fg-faint">No service visits logged yet.</p>;
  return (
    <ol className="mt-4 space-y-3 border-l border-border pl-4">
      {visits.map((v) => (
        <li key={v.id}>
          <div className="text-xs font-medium text-fg">
            {visitedLabel(v.visited)}
            {v.mileageKm !== null ? ` · ${v.mileageKm.toLocaleString("en-IN")} km` : ""}
            {v.dealerName ? ` · ${v.dealerName}` : ""}
            {v.milestoneKm !== null ? ` · for ${v.milestoneKm.toLocaleString("en-IN")} km service` : ""}
          </div>
          {v.note ? <p className="mt-1 whitespace-pre-wrap text-sm text-fg-muted">{v.note}</p> : null}
          <div className="mt-1 text-[10px] text-fg-faint">{formatCeDate(v.serviceDate)} · logged by {v.recordedBy} ({v.source === "branch" ? "branch" : "CE"}) on {formatCeDateTime(v.recordedAt)}</div>
        </li>
      ))}
    </ol>
  );
}

function LeadDetailBody({ lead, activity, serviceVisits, canEdit, showAssignee, holidays, backHref, backLabel }: { lead: AmcLeadDetail; activity: AmcLeadActivityItem[]; serviceVisits: AmcServiceVisitItem[]; canEdit: boolean; showAssignee: boolean; holidays: string[]; backHref: string; backLabel: string }) {
  const pendingMilestones = lead.milestones.filter((m) => m.status === "pending");
  const completedMilestones = lead.milestones.filter((m) => m.status === "completed");

  return (
    <main className="mx-auto w-full max-w-5xl p-4 sm:p-6">
      <Link href={backHref} className="text-xs font-medium text-fg-subtle hover:text-accent-text">← {backLabel}</Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">{lead.customerName || "Unnamed customer"}</h1>
          <p className="mt-1 font-mono text-xs text-fg-subtle">{lead.vin} · {lead.amcSaleId}</p>
        </div>
        <span className="rounded-full bg-surface-3 px-2.5 py-1 text-xs font-semibold text-fg-muted">{lead.status}</span>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-surface p-5 shadow-card">
            <h2 className="text-sm font-semibold text-fg">Lead summary</h2>
            <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Field label="Contact" value={<ContactLink value={lead.contactNumber} />} />
              <Field label="Workflow" value={lead.status} />
              <Field label="Call attempt" value={lead.attemptCount ? `F${lead.attemptCount}` : "Not called"} />
              <Field label="Next follow-up" value={lead.nextFollowUpDate ? formatCeDate(lead.nextFollowUpDate) : "—"} />
              {showAssignee ? <Field label="Assigned to" value={lead.assignedTo ?? "Unassigned"} /> : null}
              <Field label="Dealer" value={lead.dealerName ? `${lead.dealerName} (${lead.dealerCode})` : lead.dealerCode} />
            </dl>
          </section>

          <section className="rounded-lg border border-border bg-surface p-5 shadow-card">
            <h2 className="text-sm font-semibold text-fg">AMC contract</h2>
            <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Field label="Model" value={lead.model} />
              <Field label="Purchase date" value={formatCeDate(lead.purchaseDate)} />
              <Field label="Expiry date" value={formatCeDate(lead.expiryDate)} />
              <Field label="Amount paid" value={lead.amountPaid !== null ? `₹${lead.amountPaid.toLocaleString("en-IN")}` : "—"} />
              <Field label="Amount utilized" value={lead.amountUtilized !== null ? `₹${lead.amountUtilized.toLocaleString("en-IN")}` : "—"} />
              <Field
                label="Latest known mileage"
                value={
                  lead.currentMileage !== null
                    ? `${lead.currentMileage.toLocaleString("en-IN")} km${lead.currentMileageDate ? ` (as of ${formatCeDate(lead.currentMileageDate)}${lead.currentMileageSource === "manual" ? " — reported by branch/CE" : ""})` : ""}`
                    : "No service history on file"
                }
              />
            </dl>
          </section>

          <section className="rounded-lg border border-border bg-surface p-5 shadow-card">
            <h2 className="text-sm font-semibold text-fg">PM service schedule</h2>
            <p className="mt-1 text-xs text-fg-faint">Due dates are projected from the vehicle&apos;s own usage rate (latest known mileage ÷ days since purchase) against each milestone&apos;s KM target.</p>
            <div className="mt-4 overflow-x-auto rounded-md border border-border-subtle">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-2 text-[10px] uppercase tracking-wide text-fg-faint"><tr>
                  <th className="px-3 py-2 font-semibold">Milestone (km)</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Projected due</th>
                </tr></thead>
                <tbody className="divide-y divide-border-subtle">
                  {pendingMilestones.map((m) => (
                    <tr key={m.km}>
                      <td className="px-3 py-2 tabular-nums">{m.km.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2"><MilestoneBadge status={m.status} reconciledAt={m.reconciledAt} isOverdueByUsage={m.isOverdueByUsage} pastExpiry={m.pastExpiry} /></td>
                      <td className="px-3 py-2 text-fg-muted">{m.dueDate ? formatCeDate(m.dueDate) : "Not enough usage data"}</td>
                    </tr>
                  ))}
                  {completedMilestones.map((m) => (
                    <tr key={m.km} className="text-fg-faint">
                      <td className="px-3 py-2 tabular-nums">{m.km.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2"><MilestoneBadge status={m.status} reconciledAt={m.reconciledAt} isOverdueByUsage={false} pastExpiry={false} /></td>
                      <td className="px-3 py-2">—</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-lg border border-border bg-surface p-5 shadow-card">
            <h2 className="text-sm font-semibold text-fg">Service Info</h2>
            <p className="mt-1 text-xs text-fg-faint">What actually happened at each visit — came in, went to another dealer, or confirmed skipped — plus the odometer reading. Feeds the mileage used above and the milestone schedule below, independently of the mileage correction in the CE workflow panel.</p>
            {canEdit ? <ServiceVisitForm contractId={lead.contractId} /> : null}
            <ServiceVisitHistory visits={serviceVisits} />
          </section>
        </div>

        <aside className="space-y-4">
          <section className="rounded-lg border border-border bg-surface p-5 shadow-card">
            <h2 className="text-sm font-semibold text-fg">CE workflow</h2>
            {canEdit ? (
              <>
                <UpdateForm key={lead.nextFollowUpDate ?? lead.status} contractId={lead.contractId} attemptCount={lead.attemptCount} holidays={holidays} />
                <ManualMileageForm
                  contractId={lead.contractId}
                  manualMileage={lead.manualMileage}
                  manualMileageDate={lead.manualMileageDate}
                  manualMileageNote={lead.manualMileageNote}
                  manualMileageRecordedBy={lead.manualMileageRecordedBy}
                  manualMileageRecordedAt={lead.manualMileageRecordedAt}
                />
              </>
            ) : <p className="mt-3 rounded-md bg-surface-2 p-3 text-xs text-fg-subtle">Read-only here — the Customer Engagement team owns this workflow.</p>}
          </section>
          <section className="rounded-lg border border-border bg-surface p-5 shadow-card">
            <h2 className="text-sm font-semibold text-fg">Activity</h2>
            {activity.length ? (
              <ol className="mt-4 space-y-4 border-l border-border pl-4">
                {activity.map((item) => (
                  <li key={item.id}>
                    <div className="text-xs font-medium text-fg">{item.attemptNumber && item.callStatus && item.outcome ? `F${item.attemptNumber} · ${callStatusLabel(item.callStatus)} · ${item.outcome}` : item.previousStatus === item.status ? item.status : `${item.previousStatus} → ${item.status}`}</div>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-fg-muted">{item.note}</p>
                    <div className="mt-1 text-[10px] text-fg-faint">{item.author} · {formatCeDateTime(item.createdAt)}{item.nextFollowUpDate ? ` · ${item.outcome === "Appointment booked" ? "appointment" : "follow-up"} ${formatCeDate(item.nextFollowUpDate)}` : ""}</div>
                  </li>
                ))}
              </ol>
            ) : <p className="mt-3 text-xs text-fg-faint">No activity recorded yet.</p>}
          </section>
        </aside>
      </div>
    </main>
  );
}

export default async function CeAmcLeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (admin.role !== "ce_head" && admin.role !== "ce_agent" && admin.role !== "hq" && admin.role !== "branch" && admin.role !== "regional") redirect("/");
  const { id } = await params;
  const data = await loadAmcLead(id);
  if (!data) notFound();
  const { lead, activity, serviceVisits } = data;
  if (admin.role === "ce_agent" && lead.assignedTo !== admin.username) notFound();
  if (admin.role === "branch" && lead.dealerCode !== admin.branch) notFound();
  // Read-only, scoped to their own region's dealers (2026-12-17, at the
  // user's request) — same region check as /ce/amc's list.
  if (admin.role === "regional" && !(REGIONS[admin.region] as readonly string[]).includes(lead.dealerCode)) notFound();

  const canEdit = admin.role === "ce_head" || admin.role === "ce_agent" || admin.role === "branch";
  const holidays = canEdit ? [...(await loadReportHolidaySet())] : [];
  const { from } = await searchParams;

  if (admin.role === "branch") {
    const backHref = from && from.startsWith("/amc-reminders") ? from : "/amc-reminders";
    const nav = await loadNavState(admin);
    return (
      <AppShell
        current="amc-reminders"
        showDashboardLink={admin.canViewDashboard}
        isBranch={true}
        companyTabs={nav.companyTabs}
        canUpload={nav.canUpload}
        slimNav={nav.slimNav}
        queriesBadge={nav.queriesBadge}
        cancellationsBadge={nav.cancellationsBadge}
        dashboardLabel={nav.dashboardLabel}
        identity={adminIdentityLabel(admin)}
      >
        <LeadDetailBody lead={lead} activity={activity} serviceVisits={serviceVisits} canEdit={canEdit} showAssignee={false} holidays={holidays} backHref={backHref} backLabel="AMC Reminders" />
      </AppShell>
    );
  }

  const backHref = from && (from.startsWith("/ce/amc") || from.startsWith("/amc-reminders")) ? from : "/ce/amc";
  const backLabel = backHref.startsWith("/amc-reminders") ? "AMC Reminders" : "AMC due services";

  return (
    <CeShell admin={admin} current="amc">
      <LeadDetailBody lead={lead} activity={activity} serviceVisits={serviceVisits} canEdit={canEdit} showAssignee={admin.role === "ce_head" || admin.role === "hq"} holidays={holidays} backHref={backHref} backLabel={backLabel} />
    </CeShell>
  );
}
