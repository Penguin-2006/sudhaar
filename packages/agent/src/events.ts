export type AgentEvent = {
  at: string;
  agent: "harness" | "coder" | "reviewer";
  kind: "status" | "tool" | "test" | "review" | "error";
  message: string;
  detail?: string;
};

export type EventSink = (event: Omit<AgentEvent, "at">) => void;

export const noopSink: EventSink = () => {};
