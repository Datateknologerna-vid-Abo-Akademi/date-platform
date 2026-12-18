import { type RefObject, useEffect } from "react";

interface TimelineEntry {
  path: SVGPathElement;
  length: number;
  delay: number;
  duration: number;
  end: number;
}

/**
 * Port of Humanistiska föreningen's radial sweep + lettering + figure trace animation
 * (`static/hf/date/js/header-logo-animation.js`) using React ref + Web Animations API.
 */
export function useHfLogoAnimation(
  containerRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  useEffect(() => {
    if (!enabled) return;
    const container = containerRef.current;
    const svg = container?.querySelector("svg");
    if (!svg) return;

    const paths = Array.from(svg.querySelectorAll("path"));
    if (paths.length === 0) return;

    const animations: Animation[] = [];
    let cleanupTimer: number | undefined;

    const reveal = () => {
      for (const anim of animations) anim.cancel();
      animations.length = 0;
      for (const path of paths) {
        path.style.opacity = "1";
        path.style.fillOpacity = "1";
        path.style.stroke = "none";
        path.style.strokeOpacity = "0";
        path.style.removeProperty("stroke-dasharray");
        path.style.removeProperty("stroke-dashoffset");
      }
      svg.classList.remove("is-animating");
    };

    try {
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reducedMotion || typeof svg.animate !== "function") {
        reveal();
        return;
      }

      const rawPace = Number.parseFloat(getComputedStyle(svg).getPropertyValue("--hf-logo-pace"));
      const speed = Number.isFinite(rawPace) && rawPace > 0 ? rawPace : 0.7;

      const sweepDelay = 250 * speed;
      const sweepTurn = 2800 * speed;
      const dotDuration = 440 * speed;
      const fillDuration = 1100 * speed;
      const fillOverlap = 300 * speed;

      const ring = svg.querySelector<SVGPathElement>(".hf-ring");
      if (!ring) {
        reveal();
        return;
      }

      const toViewBox = (path: SVGPathElement, x: number, y: number) => {
        const ctm = path.getCTM();
        return ctm ? new DOMPoint(x, y).matrixTransform(ctm) : new DOMPoint(x, y);
      };

      const angleBetween = (pt: DOMPoint, centre: DOMPoint) =>
        ((Math.atan2(pt.y - centre.y, pt.x - centre.x) * 180) / Math.PI + 360) % 360;

      const ringBox = ring.getBBox();
      const centreLocal = {
        x: ringBox.x + ringBox.width / 2,
        y: ringBox.y + ringBox.height / 2,
      };
      const centreViewBox = toViewBox(ring, centreLocal.x, centreLocal.y);

      const parentTransform =
        (paths[0]?.parentNode as Element | null)?.getAttribute("transform") ?? "";
      const scaleMatch = /scale\(\s*(-?[\d.]+)/.exec(parentTransform);
      const scaleAbs = scaleMatch ? Math.abs(Number.parseFloat(scaleMatch[1] ?? "1")) : 1;
      const localPerVb = scaleAbs > 0 ? 1 / scaleAbs : 1;
      const strokeWidth = String((svg.viewBox?.baseVal?.width ?? 1500) * 0.0042 * localPerVb);

      const firstLetter = svg.querySelector<SVGPathElement>(".hf-letter");
      const origin = firstLetter
        ? (() => {
            const b = firstLetter.getBBox();
            return angleBetween(
              toViewBox(firstLetter, b.x + b.width / 2, b.y + b.height / 2),
              centreViewBox,
            );
          })()
        : 270;

      svg.classList.add("is-animating");

      const timeline: TimelineEntry[] = [];
      const measure = (p: SVGPathElement) => Math.ceil(p.getTotalLength()) + 24;

      // Align & collect sweeping guide circles
      for (const selector of [".hf-ring-outer", ".hf-disc-edge"]) {
        for (const path of svg.querySelectorAll<SVGPathElement>(selector)) {
          const base = path.getAttribute("transform") ?? "";
          const setRot = (deg: number) => {
            const rot = `rotate(${deg} ${centreLocal.x} ${centreLocal.y})`;
            path.setAttribute("transform", base ? `${base} ${rot}` : rot);
          };
          setRot(0);
          const p0 = path.getPointAtLength(0);
          const before = angleBetween(toViewBox(path, p0.x, p0.y), centreViewBox);
          setRot(1);
          const p1 = path.getPointAtLength(0);
          const after = angleBetween(toViewBox(path, p1.x, p1.y), centreViewBox);
          const perDeg = ((after - before + 540) % 360) - 180;
          const wanted = ((origin - before + 540) % 360) - 180;
          setRot(perDeg === 0 ? 0 : wanted / perDeg);

          timeline.push({
            path,
            length: measure(path),
            delay: sweepDelay,
            duration: sweepTurn,
            end: sweepDelay + sweepTurn,
          });
        }
      }

      // Radial dots along the sweep
      for (const path of svg.querySelectorAll<SVGPathElement>(".hf-ring-dot")) {
        const b = path.getBBox();
        const deg = angleBetween(
          toViewBox(path, b.x + b.width / 2, b.y + b.height / 2),
          centreViewBox,
        );
        const clockwise = (((deg - origin) % 360) + 360) % 360;
        const delay = sweepDelay + (clockwise / 360) * sweepTurn;
        timeline.push({
          path,
          length: measure(path),
          delay,
          duration: dotDuration,
          end: delay + dotDuration,
        });
      }

      // Arc letters in reading order
      Array.from(svg.querySelectorAll<SVGPathElement>(".hf-letter")).forEach((path, idx) => {
        const delay = 400 * speed + idx * (55 * speed);
        const duration = 560 * speed;
        timeline.push({ path, length: measure(path), delay, duration, end: delay + duration });
      });

      // Interior figure & fine detail
      Array.from(svg.querySelectorAll<SVGPathElement>(".hf-figure, .hf-detail")).forEach(
        (path, idx) => {
          const delay = 1100 * speed + idx * (75 * speed);
          const duration = 800 * speed;
          timeline.push({ path, length: measure(path), delay, duration, end: delay + duration });
        },
      );

      if (timeline.length === 0) {
        reveal();
        return;
      }

      for (const entry of timeline) {
        const s = entry.path.style;
        s.stroke = "currentColor";
        s.strokeWidth = strokeWidth;
        s.strokeLinecap = "round";
        s.strokeLinejoin = "round";
        s.strokeDasharray = `${entry.length} ${entry.length}`;
        s.strokeDashoffset = String(entry.length);
        s.fillOpacity = "0";
        s.opacity = "1";
      }

      const traceEnd = timeline.reduce((max, e) => Math.max(max, e.end), 0);
      const fillDelay = Math.max(0, traceEnd - fillOverlap);

      const scheduleFill = (path: SVGPathElement) => {
        const anim = path.animate(
          [
            { fillOpacity: 0, strokeOpacity: 1 },
            { fillOpacity: 0.88, strokeOpacity: 0.5, offset: 0.66 },
            { fillOpacity: 1, strokeOpacity: 0 },
          ],
          {
            duration: fillDuration,
            delay: fillDelay,
            easing: "cubic-bezier(.2,.7,.2,1)",
            fill: "forwards",
          },
        );
        anim.onfinish = () => {
          path.style.fillOpacity = "1";
          path.style.stroke = "none";
          path.style.strokeOpacity = "0";
        };
        animations.push(anim);
      };

      for (const entry of timeline) {
        const drawAnim = entry.path.animate(
          [{ strokeDashoffset: entry.length }, { strokeDashoffset: 0 }],
          {
            duration: entry.duration,
            delay: entry.delay,
            easing: "linear",
            fill: "forwards",
          },
        );
        drawAnim.onfinish = () => {
          entry.path.style.removeProperty("stroke-dasharray");
          entry.path.style.removeProperty("stroke-dashoffset");
        };
        animations.push(drawAnim);
        scheduleFill(entry.path);
      }

      for (const selector of [".hf-ring", ".hf-disc"]) {
        for (const path of svg.querySelectorAll<SVGPathElement>(selector)) {
          path.style.opacity = "1";
          path.style.fillOpacity = "0";
          scheduleFill(path);
        }
      }

      cleanupTimer = window.setTimeout(
        () => {
          svg.classList.remove("is-animating");
        },
        fillDelay + fillDuration + 120,
      );
    } catch {
      reveal();
    }

    return () => {
      if (cleanupTimer !== undefined) window.clearTimeout(cleanupTimer);
      for (const anim of animations) anim.cancel();
    };
  }, [containerRef, enabled]);
}
