import { sql } from "drizzle-orm";
import { bigint, bigserial, boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const RUN_STATUSES = ["queued", "running", "awaiting_approval", "no_changes", "failed", "approved", "pr_opened", "rejected"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const ACTIVE_STATUSES: RunStatus[] = ["queued", "running", "awaiting_approval", "approved"];

export const installations = pgTable("installations", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  accountLogin: text("account_login").notNull(),
  accountType: text("account_type").notNull(),
  suspended: boolean("suspended").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const runs = pgTable(
  "runs",
  {
    id: text("id").primaryKey(),
    installationId: bigint("installation_id", { mode: "number" }).notNull(),
    repoId: bigint("repo_id", { mode: "number" }).notNull(),
    owner: text("owner").notNull(),
    repo: text("repo").notNull(),
    issueNumber: integer("issue_number").notNull(),
    issueTitle: text("issue_title").notNull(),
    status: text("status").$type<RunStatus>().notNull().default("queued"),
    mode: text("mode").$type<"single" | "reviewer">().notNull(),
    trigger: text("trigger").$type<"label" | "comment" | "retry">().notNull(),
    triggeredBy: text("triggered_by").notNull(),
    baseBranch: text("base_branch"),
    baseSha: text("base_sha"),
    leaseHash: text("lease_hash"),
    result: jsonb("result"),
    error: text("error"),
    prUrl: text("pr_url"),
    prNumber: integer("pr_number"),
    decidedBy: text("decided_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    claimedAt: timestamp("claimed_at"),
    finishedAt: timestamp("finished_at"),
  },
  (table) => [
    uniqueIndex("runs_one_active_per_issue")
      .on(table.repoId, table.issueNumber)
      .where(sql`${table.status} in ('queued', 'running', 'awaiting_approval', 'approved')`),
    index("runs_created_idx").on(table.createdAt),
    index("runs_repo_idx").on(table.owner, table.repo),
  ],
);

export const runEvents = pgTable(
  "run_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    at: timestamp("at").notNull(),
    agent: text("agent").notNull(),
    kind: text("kind").notNull(),
    message: text("message").notNull(),
    detail: text("detail"),
  },
  (table) => [index("run_events_run_idx").on(table.runId, table.id)],
);
