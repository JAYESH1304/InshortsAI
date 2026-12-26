import { expect, test } from "@playwright/test";

import {
  displayUrl,
  parseCitedSources,
  reviewFlags,
  safeHttpUrl,
  splitCategorySuggestions,
} from "../../src/lib/admin/review";

test("category suggestions: first known slug is primary, unknown ones are reported", () => {
  expect(splitCategorySuggestions(["nope", "research", "big-tech", "research"], ["research", "big-tech"])).toEqual({
    primary: "research",
    others: ["big-tech"],
    unknown: ["nope"],
  });
  expect(splitCategorySuggestions([], ["research"])).toEqual({ primary: null, others: [], unknown: [] });
});

test("cited sources are parsed defensively (they are model output)", () => {
  expect(parseCitedSources(null)).toEqual([]);
  expect(parseCitedSources("x")).toEqual([]);
  expect(parseCitedSources([{ article_id: "a", url: "https://x.example" }, 3, null, { url: 5 }])).toEqual([
    { article_id: "a", url: "https://x.example" },
    { article_id: null, url: null },
  ]);
});

test("review flags: sent, cited, added later, and citations outside the cluster", () => {
  const articles = [
    { id: "a", url: "https://x.example/a?utm=1", canonical_url: "https://x.example/a" },
    { id: "b", url: "https://x.example/b", canonical_url: "https://x.example/b" },
    { id: "c", url: "https://x.example/c", canonical_url: "https://x.example/c" },
  ];
  const { flags, unmatchedCitations } = reviewFlags(articles, ["a", "b"], [
    { article_id: null, url: "https://x.example/a" }, // matches a by canonical URL
    { article_id: "b", url: null },
    { article_id: null, url: "https://elsewhere.example/z" },
  ]);
  expect(flags.get("a")).toEqual({ sentToModel: true, cited: true, addedLater: false });
  expect(flags.get("b")).toEqual({ sentToModel: true, cited: true, addedLater: false });
  expect(flags.get("c")).toEqual({ sentToModel: false, cited: false, addedLater: true });
  expect(unmatchedCitations).toEqual([{ article_id: null, url: "https://elsewhere.example/z" }]);

  // No recorded input list means the whole cluster was sent.
  expect(reviewFlags(articles, [], []).flags.get("c")?.sentToModel).toBe(true);
});

test("only http(s) links are clickable", () => {
  expect(safeHttpUrl("https://x.example/a")).toBe("https://x.example/a");
  expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
  expect(safeHttpUrl("not a url")).toBeNull();
  expect(safeHttpUrl(null)).toBeNull();
});

test("display URLs drop the scheme and are shortened", () => {
  expect(displayUrl("https://news.example.com/2026/story?x=1")).toBe("news.example.com/2026/story");
  expect(displayUrl("https://x.example/")).toBe("x.example");
  expect(displayUrl(`https://x.example/${"a".repeat(100)}`, 20)).toHaveLength(20);
});
