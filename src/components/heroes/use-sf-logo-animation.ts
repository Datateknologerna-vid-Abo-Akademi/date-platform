import { type RefObject, useEffect } from "react";

const SVG_NS = "http://www.w3.org/2000/svg";

const SF_LETTER_IDS = new Set(["path22", "path23"]);
const MOTTO_LETTER_IDS = new Set([
  "path24",
  "path25",
  "path26",
  "path27",
  "path28",
  "path29",
  "path30",
  "path31",
  "path32",
  "path33",
  "path34",
  "path35",
  "path36",
  "path37",
]);

interface TraceEntry {
  path: SVGPathElement;
  x: number;
  y: number;
  len: number;
}

/**
 * Port of SF-Klubben's Web Animations API hero crest animation
 * (`static/sf/date/js/header-logo-animation.js`) using a React ref hook
 * instead of fragile class-name selectors.
 */
export function useSfLogoAnimation(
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

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion || typeof svg.animate !== "function") {
      svg.classList.add("is-ready");
      return;
    }

    const activeAnimations: Animation[] = [];
    const timeouts: number[] = [];
    const createdNodes: Element[] = [];

    const viewBox = svg.viewBox?.baseVal;
    const centerX = viewBox ? viewBox.x + viewBox.width / 2 : 0;
    const strokeColor = "#ffffff";
    const finalFillColor = "#ffffff";

    const leafDrawDuration = 1080;
    const leafDrawDelayBase = 140;
    const leafDrawDelayStep = 42;
    const letterDrawDelayStep = 180;
    const mottoDrawDelayGap = 140;
    const mottoDrawDelayStep = 48;
    const mainTraceDelay = 120;
    const mainTraceSliceCount = 18;
    const mainTraceSliceStep = 48;
    const mainTraceSliceFadeDuration = 160;
    const sharedFillDuration = 560;
    const sharedFillOverlap = 120;

    const leafPaths: TraceEntry[] = [];
    const letterPaths: TraceEntry[] = [];
    const mottoPaths: TraceEntry[] = [];
    const mainBodyPaths: Array<{ path: SVGPathElement }> = [];

    const createSvgNode = <K extends keyof SVGElementTagNameMap>(tag: K) =>
      document.createElementNS(SVG_NS, tag);

    function applyTraceStyles(path: SVGPathElement, len: number, strokeWidth: string) {
      path.style.fill = finalFillColor;
      path.style.fillOpacity = "0";
      path.style.stroke = strokeColor;
      path.style.strokeWidth = strokeWidth;
      path.style.strokeLinecap = "round";
      path.style.strokeLinejoin = "round";
      path.style.strokeDasharray = `${len} ${len}`;
      path.style.strokeDashoffset = String(len);
      path.style.opacity = "1";
    }

    function appendCloneWithAncestorTransforms(
      targetGroup: SVGGElement,
      sourcePath: SVGPathElement,
      decorate: (clone: SVGPathElement) => void,
    ) {
      const clone = sourcePath.cloneNode(false) as SVGPathElement;
      clone.removeAttribute("class");
      decorate(clone);

      const transforms: string[] = [];
      let ancestor = sourcePath.parentNode;
      while (ancestor && ancestor !== svg) {
        if (ancestor.nodeType === 1) {
          const t = (ancestor as Element).getAttribute("transform");
          if (t) transforms.unshift(t);
        }
        ancestor = ancestor.parentNode;
      }

      let currentTarget: Element = targetGroup;
      for (const transformValue of transforms) {
        const wrapper = createSvgNode("g");
        wrapper.setAttribute("transform", transformValue);
        currentTarget.appendChild(wrapper);
        currentTarget = wrapper;
      }
      currentTarget.appendChild(clone);
    }

    for (const path of paths) {
      let bbox: DOMRect;
      let len: number;
      try {
        bbox = path.getBBox();
        len = Math.ceil(path.getTotalLength()) + 50;
      } catch {
        continue;
      }

      const pathCenterX = bbox.x + bbox.width / 2;
      path.style.opacity = "0";
      path.style.transformBox = "fill-box";
      path.style.transformOrigin = "center bottom";

      const isLeaf =
        viewBox &&
        Math.abs(pathCenterX - centerX) > viewBox.width * 0.2 &&
        bbox.width < viewBox.width * 0.18 &&
        bbox.height < viewBox.height * 0.18;

      const isCenterLetter =
        viewBox &&
        Math.abs(pathCenterX - centerX) > viewBox.width * 0.03 &&
        Math.abs(pathCenterX - centerX) < viewBox.width * 0.16 &&
        bbox.width > viewBox.width * 0.1 &&
        bbox.width < viewBox.width * 0.16 &&
        bbox.height > viewBox.height * 0.18 &&
        bbox.height < viewBox.height * 0.28;

      if (isLeaf) {
        applyTraceStyles(path, len, "0.5");
        leafPaths.push({ path, x: bbox.x, y: bbox.y + bbox.height, len });
      } else if (SF_LETTER_IDS.has(path.id) || isCenterLetter) {
        applyTraceStyles(path, len, "0.5");
        letterPaths.push({ path, x: bbox.x, y: bbox.y + bbox.height, len });
      } else if (MOTTO_LETTER_IDS.has(path.id)) {
        applyTraceStyles(path, len, "0.5");
        mottoPaths.push({ path, x: bbox.x, y: bbox.y + bbox.height, len });
      } else {
        path.style.fill = finalFillColor;
        path.style.fillOpacity = "0";
        path.style.stroke = strokeColor;
        path.style.strokeOpacity = "0";
        path.style.strokeWidth = "0";
        path.style.opacity = "1";
        mainBodyPaths.push({ path });
      }
    }

    leafPaths.sort((a, b) => b.y - a.y || a.x - b.x);
    letterPaths.sort((a, b) => a.x - b.x);
    mottoPaths.sort((a, b) => a.x - b.x);

    const sliceGroups: SVGGElement[] = [];

    if (viewBox && mainBodyPaths.length > 0) {
      const defs = createSvgNode("defs");
      createdNodes.push(defs);

      // Build sheen sweep layer
      const sweepWidth = viewBox.width * 0.28;
      const gradient = createSvgNode("linearGradient");
      gradient.setAttribute("id", "sf-logo-sweep");
      gradient.setAttribute("gradientUnits", "userSpaceOnUse");
      gradient.setAttribute("x1", "0");
      gradient.setAttribute("y1", String(viewBox.y));
      gradient.setAttribute("x2", String(viewBox.width));
      gradient.setAttribute("y2", String(viewBox.y));

      for (const stopDef of [
        { offset: "0%", opacity: "0" },
        { offset: "42%", opacity: "0" },
        { offset: "50%", opacity: "0.55" },
        { offset: "58%", opacity: "0" },
        { offset: "100%", opacity: "0" },
      ]) {
        const stop = createSvgNode("stop");
        stop.setAttribute("offset", stopDef.offset);
        stop.setAttribute("stop-color", "#ffffff");
        stop.setAttribute("stop-opacity", stopDef.opacity);
        gradient.appendChild(stop);
      }

      const clipPath = createSvgNode("clipPath");
      clipPath.setAttribute("id", "sf-logo-sweep-clip");
      clipPath.setAttribute("clipPathUnits", "userSpaceOnUse");
      const clipRect = createSvgNode("rect");
      clipRect.setAttribute("x", String(viewBox.x - sweepWidth));
      clipRect.setAttribute("y", String(viewBox.y));
      clipRect.setAttribute("width", String(sweepWidth));
      clipRect.setAttribute("height", String(viewBox.height));
      clipPath.appendChild(clipRect);
      defs.appendChild(gradient);
      defs.appendChild(clipPath);

      const sweepGroup = createSvgNode("g");
      sweepGroup.setAttribute("clip-path", "url(#sf-logo-sweep-clip)");
      sweepGroup.setAttribute("opacity", "0");
      sweepGroup.setAttribute("aria-hidden", "true");
      for (const path of paths) {
        appendCloneWithAncestorTransforms(sweepGroup, path, (clone) => {
          clone.style.fill = "url(#sf-logo-sweep)";
          clone.style.stroke = "url(#sf-logo-sweep)";
          clone.style.strokeWidth = "0.5";
          clone.style.pointerEvents = "none";
        });
      }

      svg.insertBefore(defs, svg.firstChild);
      svg.appendChild(sweepGroup);
      createdNodes.push(sweepGroup);

      const sliceHeight = viewBox.height / mainTraceSliceCount;
      for (let i = 0; i < mainTraceSliceCount; i++) {
        const sliceClip = createSvgNode("clipPath");
        const sliceId = `sf-logo-main-slice-${i}`;
        sliceClip.setAttribute("id", sliceId);
        sliceClip.setAttribute("clipPathUnits", "userSpaceOnUse");
        const rect = createSvgNode("rect");
        rect.setAttribute("x", String(viewBox.x));
        rect.setAttribute("y", String(viewBox.y + viewBox.height - (i + 1) * sliceHeight));
        rect.setAttribute("width", String(viewBox.width));
        rect.setAttribute("height", String(sliceHeight + 1));
        sliceClip.appendChild(rect);
        defs.appendChild(sliceClip);

        const group = createSvgNode("g");
        group.setAttribute("clip-path", `url(#${sliceId})`);
        group.setAttribute("aria-hidden", "true");
        group.style.opacity = "0";
        group.style.transition = `opacity ${mainTraceSliceFadeDuration}ms linear`;

        for (const entry of mainBodyPaths) {
          appendCloneWithAncestorTransforms(group, entry.path, (clone) => {
            clone.style.fill = "none";
            clone.style.fillOpacity = "0";
            clone.style.stroke = strokeColor;
            clone.style.strokeOpacity = "1";
            clone.style.strokeWidth = "0.6";
            clone.style.opacity = "1";
            clone.style.pointerEvents = "none";
          });
        }
        svg.appendChild(group);
        sliceGroups.push(group);
        createdNodes.push(group);
      }

      timeouts.push(
        window.setTimeout(() => {
          activeAnimations.push(
            sweepGroup.animate(
              [
                { opacity: 0 },
                { opacity: 1, offset: 0.15 },
                { opacity: 1, offset: 0.75 },
                { opacity: 0 },
              ],
              { duration: 650, easing: "ease-out", fill: "forwards" },
            ),
            clipRect.animate([{ x: viewBox.x - sweepWidth }, { x: viewBox.x + viewBox.width }], {
              duration: 650,
              easing: "cubic-bezier(.25,.1,.25,1)",
              fill: "forwards",
            }),
          );
        }, 1650),
      );

      timeouts.push(
        window.setTimeout(() => {
          sliceGroups.forEach((group, idx) => {
            timeouts.push(
              window.setTimeout(() => {
                group.style.opacity = "1";
              }, idx * mainTraceSliceStep),
            );
          });
        }, mainTraceDelay),
      );
    }

    const animateSeries = (
      entries: TraceEntry[],
      baseDelay: number,
      step: number,
      fillDelay: number,
      keepStroke: boolean,
    ) => {
      entries.forEach((entry, index) => {
        const traceAnim = entry.path.animate(
          [
            { opacity: 1, fillOpacity: 0, strokeDashoffset: entry.len, transform: "scale(0.94)" },
            {
              opacity: 1,
              fillOpacity: 0,
              strokeDashoffset: 0,
              transform: "scale(1.01)",
              offset: 0.88,
            },
            { opacity: 1, fillOpacity: 0, strokeDashoffset: 0, transform: "scale(1)" },
          ],
          {
            duration: leafDrawDuration,
            delay: baseDelay + index * step,
            easing: "linear",
            fill: "forwards",
          },
        );
        traceAnim.onfinish = () => {
          entry.path.style.opacity = "1";
          entry.path.style.transform = "scale(1)";
          entry.path.style.removeProperty("stroke-dasharray");
          entry.path.style.removeProperty("stroke-dashoffset");
        };
        activeAnimations.push(traceAnim);

        const fillAnim = entry.path.animate(
          keepStroke
            ? [
                { fillOpacity: 0, strokeOpacity: 1, strokeWidth: "0.5" },
                { fillOpacity: 1, strokeOpacity: 1, strokeWidth: "0.4" },
              ]
            : [{ fillOpacity: 0 }, { fillOpacity: 1 }],
          {
            duration: sharedFillDuration,
            delay: fillDelay,
            easing: "cubic-bezier(.2,.7,.2,1)",
            fill: "forwards",
          },
        );
        fillAnim.onfinish = () => {
          entry.path.style.fill = finalFillColor;
          entry.path.style.fillOpacity = "1";
        };
        activeAnimations.push(fillAnim);
      });
    };

    const rafId = requestAnimationFrame(() => {
      svg.classList.add("is-ready");
      const lastLeafEnd =
        leafDrawDelayBase +
        Math.max(leafPaths.length - 1, 0) * leafDrawDelayStep +
        leafDrawDuration;
      const lastLetterEnd =
        leafDrawDelayBase +
        Math.max(letterPaths.length - 1, 0) * letterDrawDelayStep +
        leafDrawDuration;
      const mottoBase =
        leafDrawDelayBase +
        Math.max(letterPaths.length - 1, 0) * letterDrawDelayStep +
        mottoDrawDelayGap;
      const lastMottoEnd =
        mottoBase + Math.max(mottoPaths.length - 1, 0) * mottoDrawDelayStep + leafDrawDuration;
      const lastMainEnd =
        mainTraceDelay +
        (mainTraceSliceCount - 1) * mainTraceSliceStep +
        mainTraceSliceFadeDuration;

      const sharedFillDelay = Math.max(
        0,
        Math.max(lastLeafEnd, lastLetterEnd, lastMottoEnd, lastMainEnd) - sharedFillOverlap,
      );

      animateSeries(leafPaths, leafDrawDelayBase, leafDrawDelayStep, sharedFillDelay, true);
      animateSeries(letterPaths, leafDrawDelayBase, letterDrawDelayStep, sharedFillDelay, false);
      animateSeries(mottoPaths, mottoBase, mottoDrawDelayStep, sharedFillDelay, false);

      for (const entry of mainBodyPaths) {
        const anim = entry.path.animate(
          [
            { fillOpacity: 0, strokeOpacity: 0, strokeWidth: "0" },
            { fillOpacity: 1, strokeOpacity: 1, strokeWidth: "0.4" },
          ],
          {
            duration: sharedFillDuration,
            delay: sharedFillDelay,
            easing: "cubic-bezier(.2,.7,.2,1)",
            fill: "forwards",
          },
        );
        anim.onfinish = () => {
          entry.path.style.fill = finalFillColor;
          entry.path.style.fillOpacity = "1";
        };
        activeAnimations.push(anim);
      }

      if (sliceGroups.length > 0) {
        timeouts.push(
          window.setTimeout(() => {
            for (const group of sliceGroups) {
              group.style.transition = `opacity ${sharedFillDuration}ms ease-out`;
              group.style.opacity = "0";
            }
          }, sharedFillDelay),
        );
      }
    });

    return () => {
      cancelAnimationFrame(rafId);
      for (const t of timeouts) window.clearTimeout(t);
      for (const a of activeAnimations) a.cancel();
      for (const node of createdNodes) node.remove();
    };
  }, [containerRef, enabled]);
}
