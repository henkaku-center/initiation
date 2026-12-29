"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { portalMenu, portalRoutes } from "@/lib/portal/navigation";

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

export function HeroMenu({ header = false }: { header?: boolean }) {
  const pathname = usePathname();
  if (pathname !== "/") return <PageMenu />;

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

function PageMenu() {
  const [mode, setMode] = useState<"closed" | "hover" | "active">("closed");
  const open = mode !== "closed";
  const button = useRef<HTMLButtonElement>(null);

  const leaveTimer = useRef<number | undefined>(undefined);
  const cancelLeave = () => window.clearTimeout(leaveTimer.current);

  useEffect(() => {
    if (!open) return;
    const closeOnScroll = () => setMode("closed");
    window.addEventListener("scroll", closeOnScroll, { passive: true });
    return () => {
      cancelLeave();
      window.removeEventListener("scroll", closeOnScroll);
    };
  }, [open]);

  const close = () => setMode("closed");
  return <>
    {open && <div className="pd-hero-menu-dismiss" onClick={close} aria-hidden="true" />}
    <div className="pd-hero-menu"
      onPointerEnter={cancelLeave}
      onPointerLeave={event => {
        if (!open || event.pointerType !== "mouse") return;
        leaveTimer.current = window.setTimeout(() => setMode("closed"), 140);
      }}
      onKeyDown={event => {
        cancelLeave();
        if (event.key === "Escape" && open) {
          setMode("closed");
          button.current?.focus({ preventScroll: true });
        }
        if (event.key === "Tab" && (event.shiftKey ? event.target === button.current
          : event.target === event.currentTarget.querySelector(".pd-logo-links a:last-child"))) setMode("closed");
      }}>
      <button type="button" ref={button} className="pd-hero-menu-trigger pd-brand"
        aria-label="HENKAKU COMMUNITY メニュー" aria-expanded={open} aria-controls="header-menu"
        onPointerEnter={event => {
          if (event.pointerType === "mouse" && !open) setMode("hover");
        }}
        onClick={() => setMode(mode === "active" ? "closed" : "active")}>
        <Logo />
      </button>
      <div className="pd-logo-links" role="navigation" id="header-menu" aria-label="ロゴメニュー" hidden={!open}>
        <div className="pd-hero-menu-list">
          <Link href="/#entrance" onClick={close}>Entrance</Link>
          <Link href="/#portal-top" onClick={close}>TOP</Link>
          {portalMenu.map(([href, label]) => <Link key={href} href={href} onClick={close}>{label}</Link>)}
        </div>
      </div>
    </div>
  </>;
}
