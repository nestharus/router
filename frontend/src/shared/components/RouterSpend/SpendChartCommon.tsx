"use client";

import { useMemo } from "react";

import { type DateRange } from "../../data/types";
import { LoadState } from "../../tools/LoadState";
import { addGranularity, formatInterval, formatTime } from "../../tools/timeGranularity";
import {
  Chart,
  ChartAxisType,
  type ChartData,
  type ChartReferenceLine,
  type ChartSeriesConfig,
} from "../Chart";
import { type Granularity } from "../DashboardPageFilters/useDashboardFilters";
import { displayGranularity } from "../RouterCharts/chartRange";
import { TIME_KEY } from "../RouterCharts/timeSeriesKey";

export interface SpendChartProps {
  className?: string;
  granularity: Granularity;
  range: DateRange;
}

export type ChartRows = ChartData<typeof TIME_KEY, string, number, number>;

export function TimeChart({
  categorical = false,
  config,
  dependentKeys,
  formatValue,
  granularity,
  legend = false,
  allowDependentTickDecimals = false,
  annotations,
  highlightedIndependentValue,
  mutedBarColor,
  onClickDataPoint,
  referenceLines,
  rows,
}: {
  onClickDataPoint?: (time: number) => void;
  /** Bars sit on one category per bucket instead of a padded time axis. */
  categorical?: boolean;
  highlightedIndependentValue?: number;
  mutedBarColor?: string;
  config: Record<string, ChartSeriesConfig<number, number>>;
  legend?: boolean;
  dependentKeys: readonly string[];
  formatValue: (value: number) => string;
  granularity: Granularity;
  referenceLines?: LoadState<readonly ChartReferenceLine<number, number>[]>;
  allowDependentTickDecimals?: boolean;
  annotations?: readonly { dependentKey: string; independentValue: number; label: string }[];
  rows: LoadState<readonly Record<string, number>[]>;
}) {
  const timeGranularity = displayGranularity(granularity);
  const keys = useMemo(() => LoadState.loaded(dependentKeys), [dependentKeys]);
  return (
    <Chart
      config={config}
      data={LoadState.map(rows, values => values as ChartRows)}
      dependentKeys={keys}
      groups={LoadState.loaded([dependentKeys])}
      independentKey={TIME_KEY}
      independentType={categorical ? ChartAxisType.Category : ChartAxisType.Time}
      independentDomain={
        categorical
          ? undefined
          : ([min, max]) => [
              addGranularity(min, timeGranularity, -1).getTime(),
              addGranularity(max, timeGranularity, 1).getTime(),
            ]
      }
      formatValue={formatValue}
      formatIndependentValue={value => formatTime(value, timeGranularity)}
      formatIndependentValueTooltip={value => formatInterval(value, timeGranularity)}
      allowDependentTickDecimals={allowDependentTickDecimals}
      annotations={annotations}
      highlightedIndependentValue={highlightedIndependentValue}
      mutedBarColor={mutedBarColor}
      referenceLines={referenceLines}
      legend={legend}
      onClickDataPoint={onClickDataPoint}
    />
  );
}

export function isEmpty(rows: LoadState<readonly unknown[]>) {
  return LoadState.isLoaded(rows) && rows.value.length === 0;
}
