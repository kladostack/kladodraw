import {
  pointFrom,
  pointRotateRads,
  type LocalPoint,
  type Radians,
} from "@kladodraw/math";
import type { KladodrawElement, KladodrawLinearElement } from "./types";
import { isFixedPointBinding, isLinearElement } from "./typeChecks";

/** The height of the curve, as a part of the distance between the ends. */
const HEIGHT = 0.15;
/** Ends at almost the same height get almost no curve, so nothing jumps. */
const HEIGHT_BY_RISE = 0.3;
const MAX_HEIGHT = 120;
/** An odd number, so a label sits on a point of the curve. */
const STEPS = 4;

export const isAutoCurve = (
  element: KladodrawElement | null | undefined,
): boolean =>
  !!element && isLinearElement(element) && !!element.autoCurve;

const MIDDLE = STEPS / 2;
/** Closer to a straight line than this, it becomes one. */
const STRAIGHT = 4;

/** The ends can be moved, and the middle bends the curve. */
export const isInnerCurvePoint = (
  element: KladodrawLinearElement,
  index: number,
) => isAutoCurve(element) &&
  index > 0 &&
  index < element.points.length - 1 &&
  index !== MIDDLE;

type Vector = [number, number];

/** The bend that brings the middle of the curve to a point, or next to it. */
export const getCurveBend = (
  first: LocalPoint,
  last: LocalPoint,
  middle: LocalPoint,
): number => {
  const [dx, dy] = [last[0] - first[0], last[1] - first[1]];
  const distance = Math.hypot(dx, dy);
  if (!distance) {
    return 0;
  }
  const height =
    ((first[0] + dx / 2 - middle[0]) * dy +
      (middle[1] - first[1] - dy / 2) * dx) /
    distance;
  return Math.abs(height) < STRAIGHT ? 0 : height / distance;
};

/** Follows points that were changed together, such as by flipping the line. */
export const getChangedBend = (
  element: KladodrawLinearElement,
  points: readonly LocalPoint[],
): number | null => {
  const { curveBend = null } = element;
  if (curveBend === null || points.length !== STEPS + 1) {
    return curveBend;
  }
  const bend = getCurveBend(points[0], points[STEPS], points[MIDDLE]);
  return Math.abs(bend - curveBend) < 1e-6 ? curveBend : bend;
};

/** The bend after dragging, when the middle is what was dragged. */
export const getDraggedBend = (
  element: KladodrawLinearElement,
  targets: readonly { index: number; point: LocalPoint }[],
): { curveBend?: number } => {
  const { points } = element;
  const middle = targets.find(({ index }) => index === MIDDLE);
  return isAutoCurve(element) && middle && targets.length === 1
    ? {
        curveBend: getCurveBend(
          points[0],
          points[points.length - 1],
          middle.point,
        ),
      }
    : {};
};

/** Points away from the side of the shape where the end is attached. */
const getDirection = (
  binding: KladodrawLinearElement["startBinding"],
): Vector => {
  if (!binding || !isFixedPointBinding(binding)) {
    return [0, 0];
  }
  const [x, y] = binding.fixedPoint;
  const sides: [number, Vector][] = [
    [x, [-1, 0]],
    [1 - x, [1, 0]],
    [y, [0, -1]],
    [1 - y, [0, 1]],
  ];
  return sides.reduce((a, b) => (b[0] < a[0] ? b : a))[1];
};

/**
 * Curves away from the shapes when the ends are not at the same height. The
 * result only depends on the ends, so it can be calculated again at any time.
 */
export const getAutoCurvePoints = (
  element: Pick<
    KladodrawLinearElement,
    "points" | "angle" | "startBinding" | "endBinding" | "curveBend"
  >,
): LocalPoint[] => {
  const { points, angle } = element;
  const first = points[0];
  const last = points[points.length - 1];
  const rotate = (vector: Vector, by: number) =>
    pointRotateRads(
      pointFrom<LocalPoint>(...vector),
      pointFrom<LocalPoint>(0, 0),
      by as Radians,
    );

  const [dx, dy] = rotate([last[0] - first[0], last[1] - first[1]], angle);
  const distance = Math.hypot(dx, dy);
  const height = Math.min(
    distance * HEIGHT,
    Math.abs(dy) * HEIGHT_BY_RISE,
    MAX_HEIGHT,
  );

  let side: Vector = distance ? [-dy / distance, dx / distance] : [0, 0];
  const start = getDirection(element.startBinding);
  const end = getDirection(element.endBinding);
  const sideways: Vector = [dx < 0 ? -1 : 1, 0];
  const ahead: Vector =
    Math.abs(dx) < Math.abs(dy) ? [0, Math.sign(dy)] : sideways;
  const [leaveX, leaveY] = start[0] || start[1] ? start : ahead;
  const hints: Vector[] = [
    // around the outside, when the sides do not face each other
    [start[0] + end[0], start[1] + end[1]],
    // else away from the straight way out, so several lines spread apart
    [-leaveX, -leaveY],
    sideways,
  ];
  const isOutward = hints
    .map((hint) => side[0] * hint[0] + side[1] * hint[1])
    .find((score) => Math.abs(score) > 0.1);
  if (isOutward !== undefined && isOutward < 0) {
    side = [-side[0], -side[1]];
  }

  const { curveBend } = element;
  // A bend of the user keeps its side, wherever the shapes are moved.
  const [offsetX, offsetY] =
    curveBend != null
      ? [
          -(last[1] - first[1]) * curveBend,
          (last[0] - first[0]) * curveBend,
        ]
      : rotate([side[0] * height, side[1] * height], -angle);
  return Array.from({ length: STEPS + 1 }, (_, step) => {
    if (step === 0 || step === STEPS) {
      return step === 0 ? first : last;
    }
    const at = step / STEPS;
    const bend = 4 * at * (1 - at);
    return pointFrom<LocalPoint>(
      first[0] + (last[0] - first[0]) * at + offsetX * bend,
      first[1] + (last[1] - first[1]) * at + offsetY * bend,
    );
  });
};
