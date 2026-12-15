"use client";

import * as React from "react";

/** The app installed on the home screen opens a signed-in member on his dashboard, never the marketing site
 *  (an iPad keeps the start address it was added with — the old "/"). */
export function StandaloneHome({ href }: { href: string }) {
  React.useEffect(() => {
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone) window.location.replace(href);
  }, [href]);
  return null;
}
