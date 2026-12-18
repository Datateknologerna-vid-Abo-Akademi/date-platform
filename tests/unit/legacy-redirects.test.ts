import { describe, expect, it } from "vitest";
import { getLegacyRedirect, resolveInternalNavHref } from "@/platform/routing/legacy-redirects";

describe("Legacy Django redirect map", () => {
  it("maps exact legacy authentication and archive paths", () => {
    expect(getLegacyRedirect("/members/login/")).toBe("/login");
    expect(getLegacyRedirect("/members/agent-access/")).toBe("/members/agent-access");
    expect(getLegacyRedirect("/members/agent-access/handles/")).toBe(
      "/members/agent-access/handles",
    );
    expect(getLegacyRedirect("/members/info/")).toBe("/members/profile");
    expect(getLegacyRedirect("/members/funktionar/")).toBe("/members/funktionar");
    expect(getLegacyRedirect("/members/funktionarer")).toBe("/members/functionaries");
    expect(getLegacyRedirect("/members/funktionarer/")).toBe("/members/functionaries");
    expect(getLegacyRedirect("/members/alumn/signup")).toBe("/alumni/signup");
    expect(getLegacyRedirect("/members/alumn/signup/")).toBe("/alumni/signup");
    expect(getLegacyRedirect("/archive/pictures/")).toBe("/gallery");
    expect(getLegacyRedirect("/archive/pictures/2024/")).toBe("/gallery");
    expect(getLegacyRedirect("/archive/exams/12/")).toBe("/archive/exams");
    expect(getLegacyRedirect("/archive/exam-archive-upload/")).toBe(
      "/archive/exams/archive-upload",
    );
    expect(getLegacyRedirect("/archive/exam-upload/12/")).toBe("/archive/exams");
    expect(getLegacyRedirect("/archive/exams/upload/12/")).toBe("/archive/exams");
    expect(getLegacyRedirect("/pages/equality-plan/")).toBe("/equality-plan");
    expect(getLegacyRedirect("/pages/registration-terms/")).toBe("/registration-terms");
    expect(getLegacyRedirect("/news/author/alice/")).toBe("/news/author/alice");
  });

  it("keeps path parameters only when the target changes", () => {
    expect(getLegacyRedirect("/news/articles/hello/")).toBe("/news/hello");
    expect(getLegacyRedirect("/news/aa/")).toBe("/news/aa");
    expect(getLegacyRedirect("/news/aa/first-post/")).toBe("/news/first-post");
    expect(getLegacyRedirect("/news/aa/first-post")).toBe("/news/first-post");
    expect(getLegacyRedirect("/events/foo")).toBeNull();
    expect(getLegacyRedirect("/events/foo/")).toBe("/events/foo");
    expect(getLegacyRedirect("/events/foo/change")).toBeNull();
    expect(getLegacyRedirect("/events/foo/change/")).toBe("/events/foo/change");
    expect(getLegacyRedirect("/ctf/spring")).toBeNull();
    expect(getLegacyRedirect("/ctf/spring/")).toBe("/ctf/spring");
    expect(getLegacyRedirect("/pages/styrelsen")).toBeNull();
    expect(getLegacyRedirect("/publications/alumni")).toBeNull();
    expect(getLegacyRedirect("/publications/datanytt/issue-1-2026/")).toBe(
      "/publications/datanytt?issue=issue-1-2026",
    );
    expect(getLegacyRedirect("/booking/demo_r1")).toBeNull();
    expect(getLegacyRedirect("/booking/demo_r1/")).toBe("/booking/demo_r1");
    expect(getLegacyRedirect("/booking/mine")).toBeNull();
    expect(getLegacyRedirect("/booking/mine/")).toBe("/booking/mine");
    expect(getLegacyRedirect("/booking/cancel")).toBeNull();
    expect(getLegacyRedirect("/booking/cancel/")).toBe("/booking/cancel");
    expect(getLegacyRedirect("/expenses/new")).toBeNull();
    expect(getLegacyRedirect("/expenses/claim-123")).toBeNull();
    expect(getLegacyRedirect("/expenses/claim-123/")).toBe("/expenses/claim-123");
    expect(getLegacyRedirect("/polls/poll-1")).toBeNull();
    expect(getLegacyRedirect("/polls/poll-1/")).toBe("/polls/poll-1");
    expect(getLegacyRedirect("/polls/42/results/")).toBe("/polls/42");
    expect(getLegacyRedirect("/polls/42/results")).toBe("/polls/42");
    expect(getLegacyRedirect("/polls/poll-1/results/")).toBe("/polls/poll-1");
    expect(getLegacyRedirect("/archive/documents/stadgar")).toBeNull();
    expect(getLegacyRedirect("/archive/documents/stadgar/")).toBe("/archive/documents/stadgar");
  });

  it("never returns the same path", () => {
    for (const path of [
      "/events/arsfest-27",
      "/pages/styrelsen",
      "/publications/stadgar",
      "/ctf/spring",
      "/attendance/hostmote",
      "/ctf/post-mortem",
    ]) {
      expect(getLegacyRedirect(path)).not.toBe(path);
    }
  });

  it("does not redirect paths that have no equivalent", () => {
    expect(getLegacyRedirect("/completely-unknown/")).toBeNull();
    expect(getLegacyRedirect("/polls/42/unknown/")).toBeNull();
  });

  it("matches percent-encoded legacy paths and avoids double-encoding publication issues", () => {
    expect(getLegacyRedirect("/members/funktion%C3%A4rer")).toBe("/members/functionaries");
    expect(getLegacyRedirect("/members/funktion%C3%A4rer/")).toBe("/members/functionaries");
    expect(getLegacyRedirect("/publications/datanytt/issue%201/")).toBe(
      "/publications/datanytt?issue=issue%201",
    );
    expect(getLegacyRedirect("/publications/datanytt/bad%ZZ/")).toBe(
      "/publications/datanytt?issue=bad%25ZZ",
    );
  });

  it("resolves internal navigation hrefs against legacy redirects while preserving query/hash and external links", () => {
    expect(resolveInternalNavHref("/members/alumn/signup")).toBe("/alumni/signup");
    expect(resolveInternalNavHref("/members/alumn/signup/")).toBe("/alumni/signup");
    expect(resolveInternalNavHref("/members/login/")).toBe("/login");
    expect(resolveInternalNavHref("/members/login")).toBe("/login");
    expect(resolveInternalNavHref("/pages/alumn-arg/")).toBe("/pages/alumn-arg");
    expect(resolveInternalNavHref("/members/alumn/signup?assoc=kk#form")).toBe(
      "/alumni/signup?assoc=kk#form",
    );
    expect(resolveInternalNavHref("/publications/datanytt/issue-1/?foo=bar")).toBe(
      "/publications/datanytt?issue=issue-1&foo=bar",
    );
    expect(resolveInternalNavHref("https://tfif.fi/")).toBe("https://tfif.fi/");
    expect(resolveInternalNavHref("/polls")).toBe("/polls");
  });
});
