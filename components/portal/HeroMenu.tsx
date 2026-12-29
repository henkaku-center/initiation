"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { portalMenu } from "@/lib/portal/navigation";

export function HeroMenu({ header = false }: { header?: boolean }) {
  const pathname = usePathname();
  const menuId = header ? "header-menu" : "hero-menu";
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
      <button type="button" ref={button} className={header ? "pd-hero-menu-trigger pd-brand" : "pd-hero-menu-trigger"}
        aria-label="HENKAKU COMMUNITY メニュー" aria-expanded={open} aria-controls={menuId}
        onPointerEnter={event => {
          if (event.pointerType === "mouse" && !open) setMode("hover");
        }}
        onClick={() => setMode(mode === "active" ? "closed" : "active")}>
        <svg viewBox="0 0 48 60" fill="currentColor" aria-hidden="true"><path d="M0 0 L48 37 L19 37 L0 60 Z" /></svg>
        <span>HENKAKU<small>COMMUNITY</small></span>
        <span className="pd-hero-menu-icon" aria-hidden="true" />
      </button>
      <div className="pd-logo-links" role="navigation" id={menuId} aria-label={header ? "ロゴメニュー" : "ヒーローメニュー"} hidden={!open}>
        <div className="pd-hero-menu-list">
          <Link href="/#entrance" onClick={close} onNavigate={event => {
            if (pathname !== "/") return;
            event.preventDefault();
            window.history.replaceState(null, "", "#entrance");
            const host = window as Window & { henkakuGatewayReset?: () => void };
            host.henkakuGatewayReset?.();
            document.getElementById("entrance")?.focus({ preventScroll: true });
          }}>Entrance</Link>
          <Link href="/#portal-top" onClick={close} onNavigate={event => {
            if (pathname !== "/") return;
            event.preventDefault();
            const target = document.getElementById("portal-top");
            if (!target) return;
            window.history.replaceState(null, "", "#portal-top");
            window.scrollTo({ top: Math.ceil(window.scrollY + target.getBoundingClientRect().top), behavior: "instant" });
            target.focus({ preventScroll: true });
          }}>TOP</Link>
          {portalMenu.map(([href, label]) => <Link key={href} href={href} onClick={close}>{label}</Link>)}
        </div>
      </div>
    </div>
  </>;
}
