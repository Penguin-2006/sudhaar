import type { AgentEvent } from "./events.js";
import type { SolveResult } from "./pipeline.js";

export type ClaimResponse = {
  lease: string;
  run: { id: string; mode: "single" | "reviewer"; maxSteps: number };
  repo: { owner: string; name: string; sha: string; fullName: string };
  issue: { number: number; title: string; body: string };
  token: string;
};

export class WorkerApi {
  private lease: string | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
    private readonly runId: string,
  ) {}

  private async post(path: string, body: unknown, bearer: string, attempts = 4): Promise<Response> {
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await fetch(new URL(path, this.baseUrl), {
          method: "POST",
          headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (response.status < 500) return response;
        lastError = new Error(`HTTP ${response.status}`);
      } catch (error) {
        lastError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async claim(): Promise<ClaimResponse> {
    const response = await this.post("/api/worker/claim", { runId: this.runId }, this.secret);
    const data = (await response.json().catch(() => ({}))) as ClaimResponse & { error?: string };
    if (!response.ok) throw new Error(`Claim failed (HTTP ${response.status}): ${data.error ?? "unknown error"}`);
    this.lease = data.lease;
    return data;
  }

  private leaseOrThrow() {
    if (!this.lease) throw new Error("The run has not been claimed.");
    return this.lease;
  }

  async events(events: AgentEvent[]) {
    if (events.length === 0) return;
    const response = await this.post(`/api/worker/runs/${this.runId}/events`, { events }, this.leaseOrThrow(), 2);
    if (!response.ok) throw new Error(`Sending events failed (HTTP ${response.status}).`);
  }

  async complete(result: SolveResult) {
    const response = await this.post(`/api/worker/runs/${this.runId}/complete`, { result }, this.leaseOrThrow());
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(`Reporting the result failed (HTTP ${response.status}): ${data.error ?? "unknown error"}`);
    }
  }

  async fail(message: string) {
    if (!this.lease) return;
    await this.post(`/api/worker/runs/${this.runId}/fail`, { error: message.slice(0, 2_000) }, this.lease).catch(() => {});
  }
}

export function createEventBuffer(api: WorkerApi, intervalMs = 3_000) {
  let queue: AgentEvent[] = [];
  let sending: Promise<void> = Promise.resolve();
  const flush = () => {
    const batch = queue;
    queue = [];
    sending = sending.then(() => api.events(batch)).catch((error) => {
      console.error(`[sudhaar] could not send events: ${(error as Error).message}`);
    });
    return sending;
  };
  const timer = setInterval(() => void flush(), intervalMs);
  return {
    push(event: AgentEvent) {
      queue.push(event);
      if (queue.length >= 50) void flush();
    },
    async close() {
      clearInterval(timer);
      await flush();
    },
  };
}
