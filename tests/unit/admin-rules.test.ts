import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const rules = readFileSync("firestore.rules", "utf8");

describe("admin collections are server-only", () => {
  it("never grants clients access to admin data", () => {
    for (const name of ["admin_users", "activity_logs", "admin_audit", "admin_settings"]) {
      expect(rules, name).not.toContain(name);
    }
  });

  it("ends with a catch-all deny so unlisted collections stay closed", () => {
    expect(rules).toMatch(
      /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/,
    );
  });
});

describe("activity log retention", () => {
  it("defines a TTL policy on activity_logs.expiresAt", () => {
    const config = JSON.parse(readFileSync("firestore.indexes.json", "utf8")) as {
      fieldOverrides: Array<{ collectionGroup: string; fieldPath: string; ttl?: boolean }>;
    };
    expect(config.fieldOverrides).toContainEqual(
      expect.objectContaining({
        collectionGroup: "activity_logs",
        fieldPath: "expiresAt",
        ttl: true,
      }),
    );
  });
});
