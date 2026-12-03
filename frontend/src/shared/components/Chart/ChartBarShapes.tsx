import React, { useEffect, useState } from "react";
import * as Recharts from "recharts";

import { getChartMarkDepthFilterId } from "./ChartMarkDepth";
import { Y_AXIS_TICK_COUNT } from "./constants";
import { ChartBarWhisker, ChartDataKeyType, ChartDependentAxis } from "./types";
import { useSeriesMotion } from "./useSeriesMotion";

const MIN_BAR_HEIGHT_PX = 4;
// Matches the pie slice corner radius so bars and donuts read as one family.
const BAR_CORNER_RADIUS_PX = 4;
// Cut from the segment rather than stroked: a surface-coloured stroke would ring the whole bar and
// fight the highlight and lowlight on its edges.
const STACKED_BAR_SEAM_PX = 1;
/**
 * Custom bar shape that enforces a minimum pixel height for non-zero values.
 *
 * Recharts' built-in `minPointSize` doesn't work for stacked bars because it receives
 * the cumulative stack value, not the individual bar's contribution. A 0-value bar
 * stacked on a 1000-value bar gets value[1]=1000, so minPointSize treats it as non-zero.
 *
 * This shape computes the actual bar contribution (value[1] - value[0]) and only
 * enforces the minimum height when the contribution is genuinely > 0.
 */
interface MinHeightBarProps extends Recharts.RectangleProps {
  chartId: string;
  index?: number;
  stackEdges: StackEdges;
  /** `performance.now()` when the current enter/exit phase began (see useSeriesMotion). */
  phaseStartedAt?: number;
  /** Delay between consecutive bars in the domino sequence. */
  staggerStepMs?: number;
  value?: [number, number] | number;
  whisker?: ChartBarWhisker;
}

/**
 * Places a bar in the domino sequence: it starts after the bars before it and scales about the zero
 * line of its axis, so every segment of a stacked column falls together onto the baseline.
 * `elapsedMs` is how long the phase had already run when the bar mounted, so remounts skip ahead
 * instead of replaying.
 */
function getBarMotionStyle(
  { height = 0, index = 0, value, y = 0 }: MinHeightBarProps,
  staggerStepMs: number,
  elapsedMs: number,
): React.CSSProperties {
  const [startValue, endValue] = Array.isArray(value) ? value : [0, value ?? 0];
  // Recharts draws the bar from `endValue` at `y` to `startValue` at `y + height`, linearly.
  const zeroLineY =
    startValue === endValue ? y + height : y + (endValue * height) / (endValue - startValue);
  return {
    animationDelay: `${index * staggerStepMs - elapsedMs}ms`,
    transformBox: "view-box",
    transformOrigin: `0 ${zeroLineY}px`,
  };
}

interface YAxisDomainRecorderProps {
  allowDecimals: boolean;
  axis: ChartDependentAxis;
  /** Whether the axis uses Recharts' default `[0, "auto"]` domain rather than a caller's domain. */
  isAutoDomain: boolean;
  onDomainChange: (axis: ChartDependentAxis, domain: Recharts.NumberDomain) => void;
}

/** Reports a numeric Y axis's drawn domain so it can be held fixed while the series exit. */
export function YAxisDomainRecorder({
  allowDecimals,
  axis,
  isAutoDomain,
  onDomainChange,
}: YAxisDomainRecorderProps) {
  const domain = Recharts.useYAxisDomain(axis);

  useEffect(() => {
    const [min, max] = domain ?? [];
    if (typeof min !== "number" || typeof max !== "number") return;
    if (!isAutoDomain) {
      onDomainChange(axis, [min, max]);
      return;
    }

    // The hook returns the data extent, but an "auto" axis draws out to its rounded ticks. Recharts
    // does not round an explicit domain, so freezing the extent alone would shrink the scale.
    const niceTicks = Recharts.getNiceTickValues([min, max], Y_AXIS_TICK_COUNT, allowDecimals);
    onDomainChange(axis, [
      Math.min(min, niceTicks[0]),
      Math.max(max, niceTicks[niceTicks.length - 1]),
    ]);
  }, [allowDecimals, axis, domain, isAutoDomain, onDomainChange]);

  return null;
}

/** Where a bar segment sits in its stack. A bar outside any stack is both its start and its end. */
interface StackEdges {
  isEnd: boolean;
  isStart: boolean;
}

const UNSTACKED_BAR_EDGES = { isEnd: true, isStart: true };

/**
 * Finds a bar's place in its stack at one data point. Recharts stacks positive and negative values
 * apart, so only segments on the same side of zero share the stack.
 */
export function getStackEdges<TKey extends ChartDataKeyType>(
  key: TKey,
  stackKeys: readonly TKey[] | undefined,
  row: Record<string, unknown> | undefined,
): StackEdges {
  const value = row?.[String(key)];
  if (row == null || stackKeys == null || typeof value !== "number" || value === 0) {
    return UNSTACKED_BAR_EDGES;
  }

  const segmentKeys = stackKeys.filter(stackKey => {
    const segmentValue = row[String(stackKey)];
    return typeof segmentValue === "number" && Math.sign(segmentValue) === Math.sign(value);
  });
  return { isEnd: segmentKeys.at(-1) === key, isStart: segmentKeys[0] === key };
}

export function MinHeightBar(props: MinHeightBarProps) {
  const {
    chartId,
    height = 0,
    phaseStartedAt,
    stackEdges,
    staggerStepMs,
    style,
    value,
    whisker,
    y = 0,
    ...rest
  } = props;

  // Recharts keys bars by position, so a layout shift mid-sequence remounts them. A bar mounted
  // after its phase began skips ahead by that much instead of replaying its domino step.
  const [mountedAt] = useState(() => performance.now());

  const motionStyle =
    phaseStartedAt != null && staggerStepMs != null
      ? getBarMotionStyle(props, staggerStepMs, Math.max(0, mountedAt - phaseStartedAt))
      : undefined;
  const mergedStyle = motionStyle != null ? { ...motionStyle, ...style } : style;

  const barContribution = Array.isArray(value)
    ? Math.abs(value[1] - value[0])
    : typeof value === "number"
      ? Math.abs(value)
      : 0;

  if (barContribution === 0) {
    return <Recharts.Rectangle {...rest} height={0} style={mergedStyle} y={y} />;
  }

  // Recharts draws from the end value at `y` to the start value at `y + height`, so `height` is
  // negative below zero and the first two corner radii always sit on the end side.
  const sign = height >= 0 ? 1 : -1;
  const startY = y + height;
  // Only extend the zero-adjacent segment. Growing later segments past their allocation makes
  // them overlap their neighbors, so their seam and fill stay within the original height.
  const seam = stackEdges.isStart ? 0 : Math.min(STACKED_BAR_SEAM_PX, Math.abs(height));
  const minimumLength = stackEdges.isStart ? MIN_BAR_HEIGHT_PX : 0;
  const length = Math.max(Math.abs(height) - seam, minimumLength);
  const endRadius = stackEdges.isEnd ? BAR_CORNER_RADIUS_PX : 0;
  const startRadius = stackEdges.isStart ? BAR_CORNER_RADIUS_PX : 0;
  // Light falls from above: only an upper edge no other segment covers is lit, and only an
  // uncovered lower edge is shaded.
  const depthFilterId = getChartMarkDepthFilterId(chartId, {
    isBottomShaded: sign > 0 ? stackEdges.isStart : stackEdges.isEnd,
    isTopLit: sign > 0 ? stackEdges.isEnd : stackEdges.isStart,
  });

  const rect = (
    <Recharts.Rectangle
      {...rest}
      filter={depthFilterId != null ? `url(#${depthFilterId})` : undefined}
      height={sign * length}
      radius={[endRadius, endRadius, startRadius, startRadius]}
      style={mergedStyle}
      y={startY - sign * (seam + length)}
    />
  );

  if (whisker == null || barContribution <= 0 || height <= 0) {
    return rect;
  }

  const scale = height / barContribution;
  const yLow = startY - Math.max(0, whisker.low) * scale;
  const yMedian = startY - Math.max(0, whisker.median) * scale;
  const yHigh = startY - Math.max(0, whisker.high) * scale;
  const barWidth = rest.width ?? 0;
  const cx = (rest.x ?? 0) + barWidth / 2;
  const medianHalfWidth = Math.min(9, Math.max(6, barWidth * 0.2));
  const whiskerColor = whisker.color ?? "var(--wv-text-primary)";
  const whiskerPath = `M ${cx} ${yHigh} V ${yLow} M ${cx - medianHalfWidth} ${yMedian} H ${cx + medianHalfWidth}`;

  return (
    <g>
      {rect}
      <g aria-hidden className="pointer-events-none" data-chart-distribution="" style={motionStyle}>
        <path
          d={whiskerPath}
          fill="none"
          stroke="var(--wv-bg-surface)"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={3.5}
        />
        <path
          d={whiskerPath}
          fill="none"
          stroke={whiskerColor}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.5}
        />
      </g>
    </g>
  );
}
