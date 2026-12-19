"use client";

import { useEffect } from "react";

/**
 * CSS :target only updates on real navigations, not on Next's client-side <Link> transitions
 * (history.pushState). This mirrors the URL hash onto `data-target` and scrolls to it, so a
 * citation opened from the topic page highlights its passage either way.
 */
export function HashTarget() {
  useEffect(() => {
    function mark() {
      document.querySelectorAll("[data-target]").forEach((el) => el.removeAttribute("data-target"));
      const id = decodeURIComponent(window.location.hash.slice(1));
      const target = id ? document.getElementById(id) : null;
      if (!target) return;
      // A target inside a collapsed section (the concept map) opens it first.
      for (
        let el = target.closest("details");
        el;
        el = el.parentElement?.closest("details") ?? null
      ) {
        (el as HTMLDetailsElement).open = true;
      }
      target.setAttribute("data-target", "");
      target.scrollIntoView({ block: "start" });
    }
    mark();
    window.addEventListener("hashchange", mark);
    return () => window.removeEventListener("hashchange", mark);
  }, []);
  return null;
}
