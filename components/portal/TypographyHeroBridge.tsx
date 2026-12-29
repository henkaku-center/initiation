"use client";

import { useEffect, useRef } from "react";
import { HeroControls } from "./HeroControls";
import { heroDisplayProgress, heroProgress } from "@/lib/portal/heroProgress";
import "./typography-hero-bridge.css";

type HeroWindow = Window & { henkakuGatewayReset?: () => void };
type HeroFrame = Window & {
  henkakuAssemble?: () => void;
  henkakuDisperse?: () => void;
  henkakuSetZoom?: (progress: number) => void;
};

export function TypographyHeroBridge() {
  const section = useRef<HTMLElement>(null);
  const transition = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const hero = section.current!;
    const gradient = transition.current!;
    const sticky = panel.current!;
    const iframe = frame.current!;
    const host = window as HeroWindow;
    const child = () => iframe.contentWindow as HeroFrame | null;
    let previous: number | undefined;

    let displayed = 0;
    let started: number | undefined;
    let animation: number | undefined;
    const stopIntro = () => {
      if (animation !== undefined) cancelAnimationFrame(animation);
      animation = undefined;
      started = undefined;
    };
    const paint = () => {
      animation = undefined;
      const position = previous ?? 0;
      const value = started === undefined ? position
        : heroDisplayProgress(position, performance.now() - started, displayed);
      if ((value >= .55) !== (displayed >= .55)) hero.toggleAttribute("data-blackout", value >= .55);
      displayed = value;
      hero.style.setProperty("--hero-progress", String(value));
      child()?.henkakuSetZoom?.(value);
      if (value < position) animation = requestAnimationFrame(paint);
      else started = undefined;
    };

    const waitForAssembly = () => {
      const sheet = iframe.contentDocument?.getElementById("sheet");
      // Word drift is an infinite animation. Only wait for finite CSS transitions.
      const moving = sheet?.getAnimations({ subtree: true }).some(effect =>
        "transitionProperty" in effect && effect.playState === "running"
      );
      if (moving) {
        animation = requestAnimationFrame(waitForAssembly);
        return;
      }
      // Let the completed lettering paint before starting its viewing interval.
      animation = requestAnimationFrame(() => {
        started = performance.now();
        paint();
      });
    };

    const render = () => {
      const { top, height } = hero.getBoundingClientRect();
      // The header follows the gradient. Hide the cue as soon as TOP enters view.
      hero.toggleAttribute("data-past-hero", gradient.getBoundingClientRect().bottom < window.innerHeight);
      const progress = heroProgress(top, height, sticky.getBoundingClientRect().height);
      if (progress === previous) return;
      const scene = child();
      if (progress > 0 && !previous) {
        scene?.henkakuAssemble?.();
        // Restored positions and direct navigation should render immediately.
        if (previous === 0 && progress < 1) {
          animation = requestAnimationFrame(waitForAssembly);
        }
      }
      if (progress === 0 && previous) scene?.henkakuDisperse?.();
      previous = progress;
      if (progress === 0 || progress === 1) stopIntro();
      if (animation === undefined) paint();
    };
    const syncFrame = () => {
      stopIntro();
      previous = undefined;
      render();
    };
    host.henkakuGatewayReset = () => {
      window.scrollTo({ top: 0, behavior: "instant" });
      child()?.henkakuDisperse?.();
      render();
    };

    const resize = new ResizeObserver(render);
    resize.observe(hero);
    resize.observe(sticky);
    resize.observe(gradient);
    iframe.addEventListener("load", syncFrame);
    window.addEventListener("scroll", render, { passive: true });
    window.addEventListener("resize", render);
    window.addEventListener("pageshow", syncFrame);
    render();
    return () => {
      stopIntro();
      delete host.henkakuGatewayReset;
      resize.disconnect();
      iframe.removeEventListener("load", syncFrame);
      window.removeEventListener("scroll", render);
      window.removeEventListener("resize", render);
      window.removeEventListener("pageshow", syncFrame);
    };
  }, []);

  return <>
    <section id="entrance" tabIndex={-1} ref={section} className="pd-typography-hero" aria-label="文字から変革へのヒーロー">
      <div ref={panel} className="pd-typography-hero-panel">
        <HeroControls />
        <iframe ref={frame} src="/demo-assets/gateway/henkaku-typography-hero.html" title="文字で描く変革" />
      </div>
      <span className="pd-hero-scroll-cue" aria-hidden="true">
        SCROLL
      </span>
    </section>
    <div ref={transition} className="pd-hero-transition">
      <span id="portal-top" tabIndex={-1} />
    </div>
  </>;
}
