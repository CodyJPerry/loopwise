import { describe, expect, it } from "vitest";
import { isFocusRoute } from "@/lib/focus-route";

const none = new URLSearchParams();
const M = "/topics/t1/modules/m1";

describe("isFocusRoute", () => {
  it.each([`${M}/quiz`, `${M}/practice/s1`, `${M}/assessment/a1`, `${M}/quiz/`])(
    "is true for %s",
    (path) => expect(isFocusRoute(path, none)).toBe(true),
  );

  it("is true for /review only with a session", () => {
    expect(isFocusRoute("/review", new URLSearchParams("session=abc"))).toBe(true);
    expect(isFocusRoute("/review", none)).toBe(false);
    expect(isFocusRoute("/review", new URLSearchParams("session="))).toBe(false);
    expect(isFocusRoute("/review", new URLSearchParams("topic=t1"))).toBe(false);
  });

  it.each([
    "/",
    "/topics",
    "/progress",
    "/topics/t1",
    M,
    `${M}/practice`,
    `${M}/assessment`,
    `${M}/quizzes`,
    `${M}/quiz/extra`,
    "/sources/s1",
    "/reviews",
  ])("is false for %s", (path) => expect(isFocusRoute(path, none)).toBe(false));

  it("ignores unrelated search params on other routes", () => {
    expect(isFocusRoute("/topics", new URLSearchParams("session=abc"))).toBe(false);
  });
});
