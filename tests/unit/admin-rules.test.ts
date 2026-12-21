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

describe("activity log indexes", () => {
  it("defines the composite indexes the admin Logs tab queries", () => {
    const config = JSON.parse(readFileSync("firestore.indexes.json", "utf8")) as {
      indexes: Array<{ collectionGroup: string; fields: Array<{ fieldPath: string }> }>;
    };
    const keys = config.indexes
      .filter((index) => index.collectionGroup === "activity_logs")
      .map((index) => index.fields[0]?.fieldPath);
    expect(keys).toEqual(expect.arrayContaining(["uid", "event", "outcome"]));
  });
});
