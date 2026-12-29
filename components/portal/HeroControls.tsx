"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { portalRoutes } from "@/lib/portal/navigation";

function Logo() {
  return <>
    <svg viewBox="0 0 48 60" fill="currentColor" aria-hidden="true"><path d="M0 0 L48 37 L19 37 L0 60 Z" /></svg>
    <span>HENKAKU<small>COMMUNITY</small></span>
  </>;
}

function goToTop() {
  const target = document.getElementById("portal-top");
  if (!target) return;
  window.history.replaceState(null, "", "#portal-top");
  window.scrollTo({ top: Math.ceil(window.scrollY + target.getBoundingClientRect().top), behavior: "instant" });
  target.focus({ preventScroll: true });
}

export function HeroControls({ header = false }: { header?: boolean }) {
  const pathname = usePathname();
  if (pathname !== "/") return (
    <div className="pd-hero-menu">
      <Link href="/#portal-top" className="pd-hero-menu-trigger pd-brand" aria-label="HENKAKU COMMUNITY TOPへ移動">
        <Logo />
      </Link>
    </div>
  );

  return <>
    <div className="pd-hero-menu">
      <button type="button" className={header ? "pd-hero-menu-trigger pd-brand" : "pd-hero-menu-trigger"}
        aria-label="HENKAKU COMMUNITY TOPへ移動" onClick={goToTop}>
        <Logo />
      </button>
      {!header && <Link href={portalRoutes.community} className="pd-hero-checkin">
        Check-in
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 13.5 13 3M4 3h9v9" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </Link>}
    </div>
    {!header && <button type="button" className="pd-go-to-top" onClick={goToTop}>
      Skip
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 1v13m-5-5 5 5 5-5" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    </button>}
  </>;
}
