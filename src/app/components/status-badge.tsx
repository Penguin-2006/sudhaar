const STYLES: Record<string, string> = {
  queued: "bg-neutral-100 text-neutral-700",
  running: "bg-blue-50 text-blue-700",
  awaiting_approval: "bg-amber-50 text-amber-800",
  approved: "bg-blue-50 text-blue-700",
  pr_opened: "bg-green-50 text-green-700",
  no_changes: "bg-neutral-100 text-neutral-700",
  rejected: "bg-neutral-100 text-neutral-700",
  failed: "bg-red-50 text-red-700",
};

const LABELS: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  awaiting_approval: "Needs approval",
  approved: "Opening PR",
  pr_opened: "PR opened",
  no_changes: "No changes",
  rejected: "Rejected",
  failed: "Failed",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STYLES[status] ?? STYLES.queued}`}>
      {LABELS[status] ?? status}
    </span>
  );
}
