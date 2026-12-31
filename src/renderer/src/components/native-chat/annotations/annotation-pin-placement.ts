export type PinBox = {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

type PlacedAnnotationPin = PinBox & {
  readonly x: number
  readonly y: number
  readonly crowded: boolean
}

type SlotSearchContext = {
  readonly width: number
  readonly height: number
  readonly minX: number
  readonly maxX: number
  readonly occupied: readonly PinBox[]
  readonly taken: readonly PinBox[]
}

const PIN_GAP = 2
const TEXT_PAD = 1
const INLINE_EDGE_GAP = 6
const VERTICAL_GAP = 2
const MAX_SHIFT_STEPS = 8

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function makeBox(x: number, y: number, width: number, height: number): PinBox {
  return { left: x, top: y, right: x + width, bottom: y + height }
}

function overlaps(a: PinBox, b: PinBox, pad = 0): boolean {
  return (
    a.left < b.right + pad &&
    a.right + pad > b.left &&
    a.top < b.bottom + pad &&
    a.bottom + pad > b.top
  )
}

function sameVisualLine(a: PinBox, b: PinBox): boolean {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  const minHeight = Math.min(a.bottom - a.top, b.bottom - b.top)
  return minHeight > 0 && overlap > minHeight * 0.4
}

function rowHorizontalBounds(
  line: PinBox,
  occupied: readonly PinBox[]
): { left: number; right: number } {
  let left = line.left
  let right = line.right
  for (const box of occupied) {
    if (sameVisualLine(line, box)) {
      left = Math.min(left, box.left)
      right = Math.max(right, box.right)
    }
  }
  return { left, right }
}

function findUnoccupiedSlot(
  startX: number,
  y: number,
  direction: 1 | -1,
  ctx: SlotSearchContext
): PinBox | null {
  if (ctx.maxX < ctx.minX) {
    return null
  }
  let x = clamp(startX, ctx.minX, ctx.maxX)
  for (let step = 0; step < MAX_SHIFT_STEPS; step++) {
    const candidate = makeBox(x, y, ctx.width, ctx.height)
    const pinHit = ctx.taken.find((box) => overlaps(candidate, box, PIN_GAP))
    if (pinHit) {
      x = direction === 1 ? pinHit.right + PIN_GAP : pinHit.left - ctx.width - PIN_GAP
      if (x < ctx.minX || x > ctx.maxX) {
        return null
      }
      continue
    }
    if (ctx.occupied.some((box) => overlaps(candidate, box, TEXT_PAD))) {
      return null
    }
    return candidate
  }
  return null
}

function tryRowCandidates(y: number, xs: readonly number[], ctx: SlotSearchContext): PinBox | null {
  for (const x of xs) {
    const rightShift = findUnoccupiedSlot(x, y, 1, ctx)
    if (rightShift) {
      return rightShift
    }
    const leftShift = findUnoccupiedSlot(x, y, -1, ctx)
    if (leftShift) {
      return leftShift
    }
  }
  return null
}

/**
 * Places an annotation pin close to its selected text while avoiding covering text or code:
 * 1. Above the selection's first line (Codex-style, tip pointing at the selection)
 * 2. Just after the visual line's trailing text (or last line's trailing text)
 * 3. Just before an indented visual line's leading text
 * 4. Just below the selection's last line (e.g. paragraph bottom gap)
 * 5. Crowded fallback: compact seam above the selection, flagged so resting opacity softens
 */
export function placeAnnotationPin(input: {
  originWidth: number
  selectionRects: readonly PinBox[]
  occupied: readonly PinBox[]
  width: number
  height: number
  taken: PinBox[]
  bounds?: { minX?: number; maxX?: number; minY?: number }
}): PlacedAnnotationPin {
  const { originWidth, selectionRects, occupied, width, height, taken, bounds } = input
  const first = selectionRects[0]
  const last = selectionRects.at(-1) ?? first
  const minX = bounds?.minX ?? 0
  const maxX = Math.max(minX, (bounds?.maxX ?? originWidth) - width)
  const minY = bounds?.minY ?? -height
  const ctx: SlotSearchContext = { width, height, minX, maxX, occupied, taken }

  const firstMidX = (first.left + first.right - width) / 2
  const aboveXs = [first.right - Math.min(6, width / 2), first.right - width, firstMidX, first.left]

  // 1. Directly above the selection's first line (paragraph/heading gap or shorter line above).
  const yAbove = first.top - height - VERTICAL_GAP
  if (yAbove >= minY) {
    const slot = tryRowCandidates(yAbove, aboveXs, ctx)
    if (slot) {
      taken.push(slot)
      return { ...slot, x: slot.left, y: slot.top, crowded: false }
    }
  }

  // 2. Trailing whitespace on the same visual line (code lines, list items, short lines).
  const rowTargets = last === first ? [first] : [first, last]
  for (const target of rowTargets) {
    const { right } = rowHorizontalBounds(target, occupied)
    const inlineX = right + INLINE_EDGE_GAP
    if (inlineX <= maxX) {
      const inlineY = target.top + (target.bottom - target.top - height) / 2
      const slot = findUnoccupiedSlot(inlineX, inlineY, 1, { ...ctx, minX: inlineX })
      if (slot) {
        taken.push(slot)
        return { ...slot, x: slot.left, y: slot.top, crowded: false }
      }
    }
  }

  // 3. Leading indentation space before the line (common for full-width indented code).
  const { left: firstRowLeft } = rowHorizontalBounds(first, occupied)
  const leadX = firstRowLeft - width - INLINE_EDGE_GAP
  if (leadX >= minX) {
    const leadY = first.top + (first.bottom - first.top - height) / 2
    const slot = findUnoccupiedSlot(leadX, leadY, -1, { ...ctx, maxX: leadX })
    if (slot) {
      taken.push(slot)
      return { ...slot, x: slot.left, y: slot.top, crowded: false }
    }
  }

  // 4. Directly below the selection's last line (paragraph bottom gap).
  const lastMidX = (last.left + last.right - width) / 2
  const belowXs = [last.right - Math.min(6, width / 2), last.right - width, lastMidX, last.left]
  const yBelow = last.bottom + VERTICAL_GAP
  const belowSlot = tryRowCandidates(yBelow, belowXs, ctx)
  if (belowSlot) {
    taken.push(belowSlot)
    return { ...belowSlot, x: belowSlot.left, y: belowSlot.top, crowded: false }
  }

  // 5. Dense multi-line prose with no surrounding whitespace: sit in the seam above the selection.
  let x = clamp(first.right - Math.min(6, width / 2), minX, maxX)
  let y = Math.max(minY, first.top - height * 0.65)
  for (let step = 0; step < MAX_SHIFT_STEPS; step++) {
    const candidate = makeBox(x, y, width, height)
    const pinHit = taken.find((box) => overlaps(candidate, box, PIN_GAP))
    if (!pinHit) {
      break
    }
    x = pinHit.right + PIN_GAP
    if (x > maxX) {
      x = minX
      y += height + PIN_GAP
    }
  }
  const fallback = makeBox(clamp(x, minX, maxX), y, width, height)
  taken.push(fallback)
  return { ...fallback, x: fallback.left, y: fallback.top, crowded: true }
}
