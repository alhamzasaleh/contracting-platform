"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { errorHomeHref } from "@/lib/error-page";

/** «الرئيسية» on the 404 page: staff → /dashboard, the site → "/", a client's / partner's page → none. */
export function NotFoundHome({ label }: { label: string }) {
  const href = errorHomeHref(usePathname());
  if (!href) return null;
  return (
    <Button asChild>
      <Link href={href}>{label}</Link>
    </Button>
  );
}
