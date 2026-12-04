import { describe, expect, it } from "vitest";
import { validateBranchName, validateCommitSubject } from "./check-git-conventions.js";

describe("validateBranchName", () => {
  it("accepts valid full-word branch names and exempt branches", () => {
    expect(validateBranchName("main")).toBeNull();
    expect(validateBranchName("feature/date-helpers-extraction")).toBeNull();
    expect(validateBranchName("bugfix/telegram-html-escape")).toBeNull();
    expect(validateBranchName("chore/audit-agent-docs")).toBeNull();
    expect(validateBranchName("dependabot/npm_and_yarn/typescript-7.0.2")).toBeNull();
  });

  it("rejects abbreviated prefixes, uppercase slugs, and overly long slugs", () => {
    expect(validateBranchName("feat/my-thing")?.rule).toBe("branch-name");
    expect(validateBranchName("fix/my-thing")?.rule).toBe("branch-name");
    expect(validateBranchName("feature/MyThing")?.rule).toBe("branch-name");
    expect(validateBranchName(`feature/${"a".repeat(50)}`)?.rule).toBe("branch-name");
  });
});

describe("validateCommitSubject", () => {
  it("accepts Conventional Commits and exempt merge/release commits", () => {
    expect(validateCommitSubject("feat(core): add rate limit retry with backoff")).toBeNull();
    expect(validateCommitSubject("chore: update baseline")).toBeNull();
    expect(validateCommitSubject("Version Packages (#1387)")).toBeNull();
    expect(validateCommitSubject("Merge pull request #1 from user/branch")).toBeNull();
  });

  it("rejects non-conventional or capitalized subjects", () => {
    expect(validateCommitSubject("Fixed the bug")?.rule).toBe("commit-subject");
    expect(validateCommitSubject("feat(core): Add uppercase")?.rule).toBe("commit-subject");
    expect(validateCommitSubject("feature(core): wrong type")?.rule).toBe("commit-subject");
  });
});
