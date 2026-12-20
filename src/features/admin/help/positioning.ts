import type { CardLayout, SpotlightRect, TourStepPlacement } from "./types";

const VIEWPORT_MARGIN = 16;
const CARD_GAP = 16;
const SPOTLIGHT_PADDING = 8;
const MOBILE_BREAKPOINT = 640;

export function buildSpotlightRect(
  raw: { top: number; left: number; width: number; height: number },
  viewport: { width: number; height: number },
  padding = SPOTLIGHT_PADDING,
): SpotlightRect {
  const left = Math.max(4, raw.left - padding);
  const top = Math.max(4, raw.top - padding);
  const right = Math.min(viewport.width - 4, raw.left + raw.width + padding);
  const bottom = Math.min(viewport.height - 4, raw.top + raw.height + padding);
  return {
    top,
    left,
    width: Math.max(24, right - left),
    height: Math.max(24, bottom - top),
  };
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Computes a collision-free viewport position for the floating tour card
 * relative to the spotlight cutout. Falls back cleanly to a bottom sheet on
 * narrow viewports or centered placement when no element is spotlighted.
 */
export function computeTourCardLayout(params: {
  spotlight: SpotlightRect | null;
  viewport: { width: number; height: number };
  cardWidth: number;
  cardHeight: number;
  preferred?: TourStepPlacement;
}): CardLayout {
  const { spotlight, viewport, preferred = "auto" } = params;
  const maxWidth = Math.max(260, viewport.width - VIEWPORT_MARGIN * 2);
  const width = Math.min(params.cardWidth, maxWidth);
  const height = Math.min(params.cardHeight, viewport.height - VIEWPORT_MARGIN * 2);

  if (!spotlight || preferred === "center") {
    return {
      placement: "center",
      top: clamp(
        Math.round((viewport.height - height) / 2),
        VIEWPORT_MARGIN,
        viewport.height - height - VIEWPORT_MARGIN,
      ),
      left: clamp(
        Math.round((viewport.width - width) / 2),
        VIEWPORT_MARGIN,
        viewport.width - width - VIEWPORT_MARGIN,
      ),
      width,
      arrowOffset: null,
    };
  }

  if (viewport.width < MOBILE_BREAKPOINT) {
    const spaceAbove = spotlight.top - VIEWPORT_MARGIN;
    const spaceBelow = viewport.height - (spotlight.top + spotlight.height) - VIEWPORT_MARGIN;
    const placeTop = spaceAbove > spaceBelow && spaceAbove >= height + 8;
    return {
      placement: "sheet",
      top: placeTop
        ? VIEWPORT_MARGIN
        : clamp(
            viewport.height - height - VIEWPORT_MARGIN,
            VIEWPORT_MARGIN,
            viewport.height - height - VIEWPORT_MARGIN,
          ),
      left: Math.round((viewport.width - width) / 2),
      width,
      arrowOffset: null,
    };
  }

  const spaceBelow = viewport.height - (spotlight.top + spotlight.height) - VIEWPORT_MARGIN;
  const spaceAbove = spotlight.top - VIEWPORT_MARGIN;
  const spaceRight = viewport.width - (spotlight.left + spotlight.width) - VIEWPORT_MARGIN;
  const spaceLeft = spotlight.left - VIEWPORT_MARGIN;

  const fits: Record<"bottom" | "top" | "right" | "left", boolean> = {
    bottom: spaceBelow >= height + CARD_GAP,
    top: spaceAbove >= height + CARD_GAP,
    right: spaceRight >= width + CARD_GAP,
    left: spaceLeft >= width + CARD_GAP,
  };

  const order: Array<"bottom" | "top" | "right" | "left"> =
    preferred !== "auto"
      ? [
          preferred,
          ...(["bottom", "right", "top", "left"] as const).filter((dir) => dir !== preferred),
        ]
      : ["bottom", "right", "top", "left"];

  let chosen: "bottom" | "top" | "right" | "left" | "center" =
    order.find((dir) => fits[dir]) ?? "center";

  // If nothing fits cleanly, pick the side with the largest relative clearance so we avoid covering the target when possible.
  if (chosen === "center") {
    const candidates: Array<{ dir: "bottom" | "top" | "right" | "left"; score: number }> = [
      { dir: "bottom", score: spaceBelow / Math.max(1, height) },
      { dir: "top", score: spaceAbove / Math.max(1, height) },
      { dir: "right", score: spaceRight / Math.max(1, width) },
      { dir: "left", score: spaceLeft / Math.max(1, width) },
    ];
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (best && best.score >= 0.55) {
      chosen = best.dir;
    }
  }

  if (chosen === "center") {
    return {
      placement: "center",
      top: clamp(
        Math.round((viewport.height - height) / 2),
        VIEWPORT_MARGIN,
        viewport.height - height - VIEWPORT_MARGIN,
      ),
      left: clamp(
        Math.round((viewport.width - width) / 2),
        VIEWPORT_MARGIN,
        viewport.width - width - VIEWPORT_MARGIN,
      ),
      width,
      arrowOffset: null,
    };
  }

  const targetCenterX = spotlight.left + spotlight.width / 2;
  const targetCenterY = spotlight.top + spotlight.height / 2;

  if (chosen === "bottom" || chosen === "top") {
    const left = clamp(
      Math.round(targetCenterX - width / 2),
      VIEWPORT_MARGIN,
      viewport.width - width - VIEWPORT_MARGIN,
    );
    const top =
      chosen === "bottom"
        ? clamp(
            Math.round(spotlight.top + spotlight.height + CARD_GAP),
            VIEWPORT_MARGIN,
            viewport.height - height - VIEWPORT_MARGIN,
          )
        : clamp(
            Math.round(spotlight.top - height - CARD_GAP),
            VIEWPORT_MARGIN,
            viewport.height - height - VIEWPORT_MARGIN,
          );
    const arrowOffset = clamp(Math.round(targetCenterX - left), 24, width - 24);
    return { placement: chosen, top, left, width, arrowOffset };
  }

  const top = clamp(
    Math.round(targetCenterY - height / 2),
    VIEWPORT_MARGIN,
    viewport.height - height - VIEWPORT_MARGIN,
  );
  const left =
    chosen === "right"
      ? clamp(
          Math.round(spotlight.left + spotlight.width + CARD_GAP),
          VIEWPORT_MARGIN,
          viewport.width - width - VIEWPORT_MARGIN,
        )
      : clamp(
          Math.round(spotlight.left - width - CARD_GAP),
          VIEWPORT_MARGIN,
          viewport.width - width - VIEWPORT_MARGIN,
        );
  const arrowOffset = clamp(Math.round(targetCenterY - top), 24, height - 24);
  return { placement: chosen, top, left, width, arrowOffset };
}
