import React from "react";
import * as Recharts from "recharts";

import { LoadState } from "../../tools/LoadState";
import { SafeOmit } from "../../tools/types/SafeOmit";
import {
  ChartAxisDomain,
  ChartAxisType,
  ChartConfig,
  ChartData,
  ChartDataKeyType,
  ChartDataValueType,
  ChartPointAnnotation,
  ChartReferenceLine,
} from "./types";

export interface ChartProps<
  TIndependentKey extends ChartDataKeyType,
  TDependentKey extends ChartDataKeyType,
  TIndependentValue extends ChartDataValueType,
  TDependentValue extends ChartDataValueType,
  TTooltipData = unknown,
> extends SafeOmit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  /**
   * The data for the chart. See the {@link ChartData} type for more.
   */
  data: LoadState<ChartData<TIndependentKey, TDependentKey, TIndependentValue, TDependentValue>>;
  /**
   * The keys in the chart data for the dependent values. The order of these keys determines the
   * order of the series in the chart.
   */
  dependentKeys: LoadState<readonly TDependentKey[]>;
  /**
   * The key in the chart data for the independent value. For example, in a time series chart, this
   * could be `"time"`.
   */
  independentKey: TIndependentKey;

  /**
   * Let a click anywhere in a category's column drill into that category, not
   * just a click that lands on the bar itself.
   *
   * Needed because a bar of value zero has no rectangle to hit, so the one
   * category whose answer is "none" is also the one you cannot open — and a
   * zero group still has rows behind it ("no bugs still open" is a list of
   * closed bugs). Also helps when there are too many categories for every tick
   * label to render.
   *
   * Only takes effect on charts with a single interactive series, since a
   * column-wide click cannot say which series was meant. Suppresses
   * `onClickEmpty` inside the plot area, which is why it is opt-in.
   *
   * @default false
   */
  allowCategoryClickDrillDown?: boolean;
  /**
   * Allow the ticks of the dependent axis to be decimals.
   *
   * @default false
   */
  allowDependentTickDecimals?: boolean;
  /**
   * Configuration for specific chart series.
   */
  config?: ChartConfig<TDependentKey, TIndependentValue, TDependentValue>;
  /**
   * A ref to pass to the container.
   */
  containerRef?: React.Ref<HTMLDivElement>;
  /**
   * Number of independent-axis ticks to skip when a custom category tick renderer is used on dense
   * data. Recharts' interval is zero-based, so `1` renders every other tick and `2` every third
   * tick. Time axes use Recharts' collision handling instead.
   */
  denseXAxisTickInterval?: number;
  /**
   * Label for the dependent (Y) axis.
   */
  dependentAxisLabel?: string;
  /**
   * The domain of the dependent axis. If not provided, the domain will be automatically calculated.
   */
  dependentDomain?: ChartAxisDomain<TDependentValue>;
  /**
   * The type of the dependent values.
   *
   * @default ChartAxisType.Number
   */
  dependentType?: ChartAxisType;
  /**
   * If provided, this data will be shown when the chart has no data. This can be useful to ensure
   * the chart doesn't jump around too much when data is loading.
   */
  emptyData?: ChartData<TIndependentKey, TDependentKey, TIndependentValue, TDependentValue>;
  /**
   * The message to show when the chart has no data.
   *
   * @default
   * <Card.Header className="text-center">
   *   <Card.Title>No data yet</Card.Title>
   * </Card.Header>
   */
  emptyDataMessage?: React.ReactNode;
  /**
   * Formatter for the independent values in the chart. For example, if the values are Unix
   * timestamps, this could be a function that formats them into a human-readable date string.
   *
   * @default String
   */
  formatIndependentValue?: (value: TIndependentValue) => string;
  /**
   * Formatter for the independent values in the chart, only used in the tooltip.
   * Can return a React node to display rich content like avatars.
   *
   * @default formatIndependentValue
   */
  formatIndependentValueTooltip?: (value: TIndependentValue) => React.ReactNode;
  /**
   * Formatter for the independent values in the tooltip that takes the active series into account.
   * If provided, this is used instead of formatIndependentValueTooltip.
   * Useful for showing different dates based on which series is being hovered.
   */
  formatIndependentValueTooltipForSeries?: (
    value: TIndependentValue,
    activeSeriesKey: ChartDataKeyType | null,
  ) => React.ReactNode;
  /**
   * Formatter for the dependent values in the chart. For example, if the values are in
   * milliseconds, this could be a function that formats them into a human-readable duration string.
   * To control how individual series are rendered in their tooltip, use the `formatValue` property
   * of the series config items.
   *
   * @default String
   */
  formatValue?: (value: TDependentValue) => string;
  /**
   * Formatter for the right Y-axis tick labels. When a chart uses dual axes
   * (left + right), the right axis may need different formatting (e.g. currency).
   *
   * @default formatValue
   */
  formatValueRight?: (value: TDependentValue) => string;
  /**
   * Formatter for the dependent values in the chart, only used in the tooltip. See {@link formatValue}.
   *
   * @default formatValue
   */
  formatValueTooltip?: (value: TDependentValue) => string;
  /**
   * Series that should be grouped together on the chart. For bar charts, grouped series will be
   * shown in a stacked bar. For line charts, there is no visual difference between grouped and
   * ungrouped series.
   */
  groups?: LoadState<readonly (readonly TDependentKey[])[]>;
  /**
   * The set of series hidden by legend clicks. If not provided, the chart will manage its own
   * state internally.
   */
  hiddenSeries?: ReadonlySet<TDependentKey>;
  /**
   * Hides the axes and ticks.
   *
   * @default false
   */
  hideAxes?: boolean;
  /**
   * Hides the left value axis and its gutter but keeps the time axis, for charts whose scale is
   * implied, such as shares that always fill 0–100%.
   *
   * @default false
   */
  hideDependentAxis?: boolean;
  /**
   * When true, a hidden series is removed from the legend entirely instead of
   * rendering dimmed. Only safe when another control (e.g. a series visibility
   * dropdown) remains available to re-show it — otherwise the legend's own
   * click-to-toggle is the only way back.
   *
   * @default false
   */
  hideHiddenSeriesFromLegend?: boolean;
  /**
   * Explicit pixel height for the independent (X) axis. Useful with a custom
   * {@link independentTick} that needs more vertical room than Recharts' default (e.g. to
   * wrap long labels onto multiple lines). When omitted, Recharts' default height is used.
   */
  independentAxisHeight?: number;
  /**
   * Label for the independent (X) axis.
   */
  independentAxisLabel?: string;
  /**
   * The domain of the independent axis. If not provided, the domain will be automatically calculated.
   */
  independentDomain?: ChartAxisDomain<TIndependentValue>;
  /**
   * A custom renderer for the independent axis ticks.
   */
  independentTick?: (value: TIndependentValue) => React.ReactNode;
  /**
   * Tick interval to use with a custom independent tick renderer. Category axes render every custom
   * tick by default; time axes let Recharts skip colliding labels by default.
   */
  independentTickInterval?: Recharts.XAxisProps["interval"];
  /**
   * The type of the independent values.
   *
   * @default ChartAxisType.Category
   */
  independentType?: ChartAxisType;
  /**
   * Whether to show the legend for the chart.
   *
   * @default false
   */
  legend?: boolean;
  /** External legend host; keeps the chart's series payload and interaction context. */
  legendPortal?: HTMLElement | null;
  /** Overrides the portaled legend's layout; only applies with {@link legendPortal}. */
  legendPortalClassName?: string;
  /**
   * Trims the plot to the content edges: a fixed-width left Y-axis gutter instead of one measured
   * from the summed series values, no reserved right Y-axis, narrower gaps between bars, and a
   * small outer margin for end dots.
   *
   * @default false
   */
  fullBleed?: boolean;
  /**
   * Reference lines to draw on the chart.
   */
  referenceLines?: LoadState<readonly ChartReferenceLine<TIndependentValue, TDependentValue>[]>;
  /**
   * If provided, used to render additional data in the tooltip.
   */
  renderTooltipData?: (
    data: TTooltipData,
    independentValue: TIndependentValue | null,
    activeSeriesKey: ChartDataKeyType | null,
  ) => React.ReactNode;
  /**
   * Style to apply to the chart.
   */
  renderDataPointTooltip?: (value: TIndependentValue, seriesKey: TDependentKey) => React.ReactNode;
  style?: React.CSSProperties;
  /**
   * Whether to show the tooltip.
   *
   * @default true
   */
  tooltip?: boolean;
  /**
   * Whether the tooltip should draw its independent-axis guide through the plot.
   *
   * @default true
   */
  tooltipCursor?: boolean;

  /**
   * The series that the user is currently hovering over, if any. If not provided, the chart will
   * manage its own state internally. If provided, {@link setActiveSeries} must also be provided.
   */
  activeSeries?: TDependentKey;
  /**
   * If provided, highlights the bar(s) with this independent value by dimming all other bars.
   * Similar to hover behavior but for a specific independent value.
   */
  highlightedIndependentValue?: TIndependentValue;
  /**
   * With {@link highlightedIndependentValue}, paints the other bars this color at full opacity
   * instead of fading them, so the highlighted bucket stands out against a neutral field.
   */
  mutedBarColor?: string;
  /** Labelled markers on individual data points, such as a bucket that breaks from the pattern. */
  annotations?: readonly ChartPointAnnotation<
    Extract<TIndependentValue, ChartDataKeyType>,
    TDependentKey
  >[];
  /**
   * If provided, this callback will be called when the user clicks on a data point in the chart
   * (a bar, line, or area).
   */
  onClickDataPoint?: (value: TIndependentValue, seriesKey: TDependentKey) => void;
  /** Restricts drilldown to actual marks instead of the nearest bucket in the plot. */
  pointDrillDownOnly?: boolean;
  /**
   * Reports the independent value of the bar currently hovered or keyboard-focused.
   * Clears with `undefined` when focus or the pointer leaves that bar.
   */
  onHoverIndependentValue?: (value: TIndependentValue | undefined) => void;
  /**
   * If provided, this callback will be called when the user clicks on an empty area of the chart
   * (not on a bar or line).
   */
  onClickEmpty?: () => void;
  /**
   * The setter for the active series. If not provided, the chart will manage its own state
   * internally. If provided, {@link activeSeries} must also be provided.
   */
  setActiveSeries?: React.Dispatch<React.SetStateAction<TDependentKey | undefined>>;
  /**
   * The setter for the hidden series. If not provided, the chart will manage its own state
   * internally. If provided, {@link hiddenSeries} must also be provided.
   */
  setHiddenSeries?: React.Dispatch<React.SetStateAction<ReadonlySet<TDependentKey>>>;
  /**
   * Optional function to sort the chart data. Called whenever the data or hidden series change,
   * which lets sort logic react to series visibility (e.g. excluding hidden series from totals).
   * Receives a mutable copy of the data array — the function may sort in place or return a new
   * array.
   */
  sortData?: (
    data: ChartData<TIndependentKey, TDependentKey, TIndependentValue, TDependentValue>,
    hiddenSeries: ReadonlySet<TDependentKey>,
  ) => ChartData<TIndependentKey, TDependentKey, TIndependentValue, TDependentValue>;
}
