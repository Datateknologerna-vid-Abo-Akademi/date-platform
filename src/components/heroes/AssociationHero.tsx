import type { AssociationConfig, HeroAnimation } from "@associations/schema";
import { type ComponentType, lazy, type RefObject, Suspense, useRef } from "react";

type HeroSvgProps = {
  id: string;
  svgMarkup: string;
  className: string;
  ariaLabel: string;
};

type HeroAnimationHook = (containerRef: RefObject<HTMLDivElement | null>, enabled: boolean) => void;

function useNoopAnimation(_containerRef: RefObject<HTMLDivElement | null>, _enabled: boolean) {}

function createAnimatedHeroSvg(animation: HeroAnimation): ComponentType<HeroSvgProps> {
  return lazy(async () => {
    const animationHook =
      animation === "sf-trace"
        ? await import("./use-sf-logo-animation").then(
            (m): HeroAnimationHook => m.useSfLogoAnimation,
          )
        : animation === "hf-trace"
          ? await import("./use-hf-logo-animation").then(
              (m): HeroAnimationHook => m.useHfLogoAnimation,
            )
          : useNoopAnimation;

    return {
      default: function AnimatedHeroSvg({ id, svgMarkup, className, ariaLabel }: HeroSvgProps) {
        const svgContainerRef = useRef<HTMLDivElement>(null);
        animationHook(svgContainerRef, true);
        return (
          <div
            ref={svgContainerRef}
            data-hero-svg={id}
            className={className}
            aria-label={ariaLabel}
            role="img"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted association SVG artwork from external deploy config
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        );
      },
    };
  });
}

const ANIMATED_HERO_SVG_COMPONENTS: Record<HeroAnimation, ComponentType<HeroSvgProps>> = {
  none: createAnimatedHeroSvg("none"),
  "hf-trace": createAnimatedHeroSvg("hf-trace"),
  "sf-trace": createAnimatedHeroSvg("sf-trace"),
};

function HeroArtwork({
  association,
  className,
}: {
  association: AssociationConfig;
  className: string;
}) {
  const svgMarkup = association.hero?.svgMarkup;
  const logoUrl = association.hero?.logoUrl ?? association.branding.footerLogoUrl;
  const ariaLabel = association.hero?.logoAlt ?? association.fullName;
  const animation = association.hero?.animation ?? "none";

  if (svgMarkup) {
    const Component = ANIMATED_HERO_SVG_COMPONENTS[animation];
    return (
      <Suspense
        fallback={
          <div
            data-hero-svg={association.id}
            className={className}
            aria-label={ariaLabel}
            role="img"
          />
        }
      >
        <Component
          id={association.id}
          svgMarkup={svgMarkup}
          className={className}
          ariaLabel={ariaLabel}
        />
      </Suspense>
    );
  }

  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={ariaLabel}
        className={`max-h-[28vh] w-auto object-contain ${
          association.branding.invertFooterLogo ? "brightness-0 invert" : ""
        }`}
      />
    );
  }

  return null;
}

/**
 * Renders the association hero according to `association.hero.variant`, with
 * optional inline vector artwork (`hero.svgMarkup`) and trace animation
 * choreography (`hero.animation`) supplied by the association's external config.
 */
export function AssociationHero({ association }: { association: AssociationConfig }) {
  const variant = association.hero?.variant ?? "standard";
  const title = association.hero?.title ?? association.name;
  const subtitle = association.hero?.subtitle;

  if (variant === "minimal-pattern") {
    return (
      <header className="hero-pulterit-bg relative flex min-h-[52vh] flex-col items-center justify-center overflow-hidden px-4 py-[clamp(48px,8vh,88px)]">
        <div className="relative z-10 flex flex-col items-center p-[clamp(16px,2vw,24px)]">
          <HeroArtwork association={association} className="hero-svg-pulterit w-[min(48vh,56vw)]" />
          <h1 className="sr-only">{title}</h1>
        </div>
      </header>
    );
  }

  if (variant === "gradient-emblem") {
    return (
      <header className="hero-impuls-bg relative flex min-h-[68vh] flex-col items-center justify-center px-4 pb-14 pt-14 text-center text-white sm:pb-16 sm:pt-16">
        <div className="flex flex-col items-center gap-[1.35rem]">
          <HeroArtwork
            association={association}
            className="hero-svg-impuls aspect-square w-[clamp(14rem,34vh,24rem)] max-w-[78vw]"
          />
          <h1 className="hero-title-impuls text-[clamp(3.2rem,1.9rem+4.4vw,6.2rem)] font-bold uppercase leading-none tracking-[0.04em] text-white drop-shadow-[0_14px_34px_rgba(0,0,0,0.22)]">
            {title}
          </h1>
        </div>
      </header>
    );
  }

  if (variant === "centered-crest") {
    return (
      <header className="relative flex min-h-[45vh] flex-col items-center justify-center bg-[var(--assoc-primary)] px-4 py-[6vh] text-center text-white sm:py-[9vh]">
        <div className="flex flex-col items-center gap-7">
          <HeroArtwork
            association={association}
            className="hero-svg-hf aspect-square w-[clamp(16rem,12.8rem+18.7vw,30rem)] max-w-[78vw]"
          />
          <div className="space-y-1.5">
            <h1 className="hero-title-hf text-[clamp(1.4rem,1.1rem+1.7vw,1.9rem)] font-bold leading-[1.2] tracking-[-0.02em] text-white min-[551px]:text-[clamp(1.75rem,1.2rem+3vw,3.5rem)]">
              {title}
            </h1>
            {subtitle ? (
              <p className="hero-subtitle-hf whitespace-nowrap text-[0.95rem] font-bold tracking-[-0.01em] text-white/95 min-[551px]:text-[clamp(1.05rem,0.8rem+1.4vw,2rem)]">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
      </header>
    );
  }

  if (variant === "editorial-badge") {
    return (
      <header className="relative flex min-h-[45vh] flex-col items-center justify-center bg-[var(--assoc-primary)] px-4 py-[6vh] text-center text-white sm:py-[9vh]">
        <div className="flex flex-col items-center gap-7">
          <HeroArtwork
            association={association}
            className="hero-svg-sf aspect-square w-[clamp(16.1rem,12.8rem+18.7vw,30.6rem)] max-w-[78vw]"
          />
          <div className="space-y-2">
            <h1 className="hero-title-sf text-[clamp(1.23rem,0.94rem+1.7vw,1.66rem)] font-normal uppercase tracking-[0.04em] text-white min-[551px]:text-[clamp(1.5rem,1rem+2.5vw,3rem)]">
              {title}
            </h1>
            {subtitle ? (
              <p className="hero-subtitle-sf whitespace-nowrap text-[0.765rem] font-bold tracking-[0.06rem] text-white/95 min-[551px]:text-[clamp(0.8rem,0.7rem+1vw,1.3rem)] min-[551px]:tracking-[clamp(0.08rem,0.1rem+0.25vw,0.28rem)]">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
      </header>
    );
  }

  if (variant === "botanical-crest") {
    return (
      <header className="relative flex min-h-[50vh] flex-col items-center justify-center overflow-hidden bg-[var(--assoc-primary)] px-4 pb-16 pt-10 text-center text-white sm:pb-20 sm:pt-14">
        <div className="relative z-10 flex w-full flex-col items-center gap-4">
          <HeroArtwork
            association={association}
            className="hero-svg-crest h-[35vh] w-full max-w-[90vw]"
          />
          <div className="space-y-1.5">
            <h1 className="hero-title-fade text-[clamp(2.25rem,8vw,4rem)] font-normal uppercase leading-[1.15] text-white">
              {title}
            </h1>
            {subtitle ? (
              <p className="hero-subtitle-fade text-[clamp(0.9rem,3vw,1.2rem)] font-bold tracking-[0.5rem] text-white/90">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
        <svg
          className="pointer-events-none absolute bottom-0 left-0 h-10 w-full text-white/10 sm:h-14"
          viewBox="0 0 1440 80"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            fill="currentColor"
            d="M0,32 C240,80 480,0 720,36 C960,72 1200,12 1440,42 L1440,80 L0,80 Z"
          />
        </svg>
      </header>
    );
  }

  if (variant === "crest") {
    return (
      <header className="relative flex min-h-[45vh] flex-col items-center justify-center bg-[var(--assoc-primary)] px-4 pb-[3vh] pt-10 text-center text-white sm:pt-14">
        <div className="flex w-full flex-col items-center gap-3">
          <HeroArtwork
            association={association}
            className="hero-svg-crest h-[30vh] w-full max-w-[90vw]"
          />
          <div className="space-y-1">
            <h1 className="hero-title-fade text-[min(calc(0.96*7vh),7vw)] font-normal uppercase leading-[1.15] text-white">
              {title}
            </h1>
            {subtitle ? (
              <p className="hero-subtitle-fade text-[min(2.5vh,3.5vw)] font-bold tracking-[0.74em] text-white/95">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
      </header>
    );
  }

  if (variant === "classic-emblem") {
    return (
      <header className="relative flex min-h-[calc(65svh-4rem)] flex-col items-center justify-center bg-[var(--assoc-primary)] px-4 py-[6vh] text-center text-white sm:py-[9vh]">
        <div className="flex flex-col items-center gap-2">
          <HeroArtwork
            association={association}
            className="hero-svg-date aspect-[1465/1438] w-[min(31.5vh,47vw)]"
          />
          <div className="space-y-1">
            <h1 className="hero-title-fade text-[min(calc(0.8*7vh),7vw)] font-normal uppercase leading-[1.2] text-white">
              {title}
            </h1>
            {subtitle ? (
              <p className="hero-subtitle-fade whitespace-nowrap text-[min(calc(0.8*2.5vh),3.5vw)] font-bold tracking-[min(1vh,1vw)] text-white/95">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
      </header>
    );
  }

  // Standard default hero (clean emblem/logo or typography-led header)
  return (
    <header className="relative flex min-h-[42vh] flex-col items-center justify-center bg-[var(--assoc-primary)] px-4 py-[6vh] text-center text-white sm:py-[8vh]">
      <div className="flex flex-col items-center gap-4">
        <HeroArtwork
          association={association}
          className="hero-svg-crest h-[24vh] w-full max-w-[80vw]"
        />
        <div className="space-y-1.5">
          <h1 className="hero-title-fade text-[clamp(2rem,5vw,4rem)] font-normal uppercase leading-[1.15] text-white">
            {title}
          </h1>
          {subtitle ? (
            <p className="hero-subtitle-fade text-[clamp(0.95rem,2vw,1.35rem)] font-semibold tracking-[0.18em] text-white/90">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>
    </header>
  );
}
