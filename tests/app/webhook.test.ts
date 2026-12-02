import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { secretsMatch, verifyWebhookSignature } from "@/lib/github";
import { parseCommand } from "@/lib/webhook";

describe("webhook helpers", () => {
  it("parses /sudhaar commands on the first line only", () => {
    expect(parseCommand("/sudhaar")).toEqual({ mode: null });
    expect(parseCommand("  /Sudhaar reviewer  \nplease")).toEqual({ mode: "reviewer" });
    expect(parseCommand("/sudhaar single")).toEqual({ mode: "single" });
    expect(parseCommand("/sudhaar now please")).toBeNull();
    expect(parseCommand("please /sudhaar")).toBeNull();
    expect(parseCommand("")).toBeNull();
  });

  it("verifies GitHub signatures", () => {
    const body = JSON.stringify({ hello: "world" });
    const good = `sha256=${createHmac("sha256", "s3cret-s3cret-123").update(body).digest("hex")}`;
    expect(verifyWebhookSignature("s3cret-s3cret-123", body, good)).toBe(true);
    expect(verifyWebhookSignature("s3cret-s3cret-123", `${body} `, good)).toBe(false);
    expect(verifyWebhookSignature("other-secret-1234", body, good)).toBe(false);
    expect(verifyWebhookSignature("s3cret-s3cret-123", body, null)).toBe(false);
    expect(verifyWebhookSignature("s3cret-s3cret-123", body, "sha1=abc")).toBe(false);
  });

  it("compares worker secrets without length leaks", () => {
    expect(secretsMatch("a".repeat(40), "a".repeat(40))).toBe(true);
    expect(secretsMatch("a".repeat(40), "a".repeat(39))).toBe(false);
    expect(secretsMatch("a".repeat(40), null)).toBe(false);
  });
});
