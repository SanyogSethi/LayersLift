export interface OverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface OverlayPosition {
  left: number;
  top: number;
  placement: 'below' | 'above';
}

const GAP_PX = 8;
const EDGE_MARGIN_PX = 8;

/**
 * Computes overlay coordinates beside a selection rect, preferring below,
 * flipping above when there is insufficient vertical space below, and clamping
 * to keep the overlay inside the viewport.
 */
export function computeOverlayPosition(
  selectionRect: OverlayRect,
  overlaySize: { width: number; height: number },
  viewport: ViewportSize,
): OverlayPosition {
  const maxLeft = Math.max(EDGE_MARGIN_PX, viewport.width - overlaySize.width - EDGE_MARGIN_PX);
  const left = Math.min(Math.max(EDGE_MARGIN_PX, selectionRect.left), maxLeft);

  const selectionBottom = selectionRect.top + selectionRect.height;
  const spaceBelow = viewport.height - selectionBottom - EDGE_MARGIN_PX;
  const spaceAbove = selectionRect.top - EDGE_MARGIN_PX;

  let placement: 'below' | 'above' = 'below';
  let top = selectionBottom + GAP_PX;

  if (spaceBelow < overlaySize.height + GAP_PX && spaceAbove > spaceBelow) {
    placement = 'above';
    top = selectionRect.top - overlaySize.height - GAP_PX;
  }

  const maxTop = Math.max(EDGE_MARGIN_PX, viewport.height - overlaySize.height - EDGE_MARGIN_PX);
  top = Math.min(Math.max(EDGE_MARGIN_PX, top), maxTop);

  return { left: Math.round(left), top: Math.round(top), placement };
}
