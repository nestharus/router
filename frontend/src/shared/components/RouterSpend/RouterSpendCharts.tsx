"use client";

import { useMemo, useState } from "react";

import {
  RouterCostType,
  RouterMetricGroup,
  type RouterMetricPoint,
  RouterMetricType,
} from "../../data/metricSeries";
import { type DateRange } from "../../data/types";
import { useRouterDrillDown } from "../../data/useRouterDrillDown";
import { useRouterMetricSeries, useRouterReportSummary } from "../../data/useRouterMetricSeries";
import {
  MODEL_FAMILY_LABEL,
  modelFamily,
  type RouterModelFamily,
} from "../../objects/RouterModelFamily";
import { AccountChartColorToken, ChartColorToken } from "../../tools/chartColors/palette";
import { formatRouterModelName, formatUSD, formatUSDCompact } from "../../tools/format";
import { LoadState } from "../../tools/LoadState";
import { routerSavingsRate } from "../../tools/routerCost";
import { Text } from "../atoms/Text";
import { type ChartSeriesConfig, ChartSeriesType } from "../Chart/types";
import { ChartCard } from "../ChartCard";
import { type Granularity } from "../DashboardPageFilters/useDashboardFilters";
import { ErrorCard } from "../ErrorCard";
import { Listogram, ListogramSelector } from "../Listogram";
import { LoadStateWrapper } from "../LoadStateWrapper";
import { displayGranularity, latestCompleteBucket, previousRange } from "../RouterCharts/chartRange";
import { TIME_KEY } from "../RouterCharts/timeSeriesKey";
import { periodPercentChange, RouterChartHeadline } from "../RouterCharts/RouterChartHeadline";
import { ROUTER_SOURCE_MARK } from "../RouterCharts/routerSourceMark";
import { RouterConnectEmptyState } from "../RouterConnectEmptyState";
import {
  TimeChart,
  isEmpty,
  type SpendChartProps,
  type ChartRows,
} from "./SpendChartCommon";
import {
  costBuckets,
  costTotals,
  cumulativeSavings,
  rangeSavings,
  rangeSavingsRate,
} from "./spendMath";
export { costBuckets, costTotals, cumulativeSavings, rangeSavings } from "./spendMath";

const COMPARISON_FALLBACK = "the comparison model";
function UnpricedComparisonState({ comparisonModel }: { comparisonModel: string }) {
  return (
    <div className="flex h-full items-center justify-center">
      <Text variant="p" className="text-wv-secondary">
        {`${comparisonModel.charAt(0).toUpperCase()}${comparisonModel.slice(1)} couldn't be priced for this range.`}
      </Text>
    </div>
  );
}

function useComparisonLabel(range: DateRange) {
  const comparisonModel = LoadState.unwrap(useRouterReportSummary(range))?.comparisonModel;
  return comparisonModel ? formatRouterModelName(comparisonModel) : COMPARISON_FALLBACK;
}

/** Bucketed cost for the range plus the same-length window before it, for period change. */
function useCostSeries(granularity: Granularity, range: DateRange) {
  const current = useRouterMetricSeries({
    granularity,
    group: RouterMetricGroup.CostType,
    range,
    type: RouterMetricType.Cost,
  });
  const previous = useRouterMetricSeries({
    granularity: null,
    group: RouterMetricGroup.CostType,
    range: previousRange(range),
    type: RouterMetricType.Cost,
  });
  return { current, previous };
}

function isComparisonUnpriced(current: LoadState<{ values: readonly RouterMetricPoint[] }>) {
  return (
    LoadState.isLoaded(current) &&
    current.value.values.length > 0 &&
    costTotals(current.value.values).comparison == null
  );
}

const SAVINGS_KEY = "saved";
const EXTRA_COST_KEY = "extra";

export enum RouterCostView {
  Breakdown = "breakdown",
  Trend = "trend",
}

const COST_VIEW_LABELS: Record<RouterCostView, string> = {
  [RouterCostView.Breakdown]: "Breakdown",
  [RouterCostView.Trend]: "Trend",
};

const COST_VIEWS = [RouterCostView.Trend, RouterCostView.Breakdown] as const;

const TREND_KEYS = [RouterCostType.Actual, RouterCostType.Comparison] as const;
const ACTUAL_ONLY_KEYS = [RouterCostType.Actual] as const;
const BREAKDOWN_KEYS = [RouterCostType.Actual, SAVINGS_KEY, EXTRA_COST_KEY] as const;

/** Hosted's cost drill-down: the sessions behind a clicked cost bucket. */
function useRouterCostDrillDown({
  cumulative,
  granularity,
  range,
}: {
  cumulative?: boolean;
  granularity: Granularity;
  range: DateRange;
}) {
  const { drillDownModal, openDrillDown } = useRouterDrillDown({
    cumulative,
    granularity,
    group: RouterMetricGroup.CostType,
    range,
    type: RouterMetricType.Cost,
  });
  return {
    drillDownModal,
    onClickDataPoint:
      openDrillDown == null ? undefined : (time: number) => openDrillDown({ bucketStart: time }),
  };
}

/** Catalog cost against the comparison model: two lines, or bars split into cost and saving. */
export function RouterCostBreakdownChart({
  className,
  defaultView = RouterCostView.Breakdown,
  granularity,
  range,
}: SpendChartProps & { defaultView?: RouterCostView }) {
  const [view, setView] = useState(defaultView);
  const comparisonModel = useComparisonLabel(range);
  const { current, previous } = useCostSeries(granularity, range);
  const buckets = useMemo(
    () => LoadState.map(current, ({ values }) => costBuckets(values)),
    [current],
  );
  const rows = useMemo(
    () =>
      LoadState.map(buckets, values =>
        values.map(({ actual, comparison, time }): Record<string, number> =>
          comparison == null
            ? { [RouterCostType.Actual]: actual, [TIME_KEY]: time }
            : view === RouterCostView.Trend
              ? {
                  [RouterCostType.Actual]: actual,
                  [RouterCostType.Comparison]: comparison,
                  [TIME_KEY]: time,
                }
              : {
                  [EXTRA_COST_KEY]: Math.max(actual - comparison, 0),
                  [RouterCostType.Actual]: Math.min(actual, comparison),
                  [SAVINGS_KEY]: Math.max(comparison - actual, 0),
                  [TIME_KEY]: time,
                },
        ),
      ),
    [buckets, view],
  );
  const config: Record<string, ChartSeriesConfig<number, number>> = view === RouterCostView.Trend
    ? {
        [RouterCostType.Actual]: {
          color: ChartColorToken.Blue,
          label: "Catalog cost",
          type: ChartSeriesType.Line,
        },
        [RouterCostType.Comparison]: {
          color: ChartColorToken.Red,
          label: `Comparison cost (${comparisonModel})`,
          type: ChartSeriesType.Line,
        },
      }
    : {
        [EXTRA_COST_KEY]: {
          color: ChartColorToken.Red,
          dashed: true,
          label: `Extra cost vs ${comparisonModel}`,
          type: ChartSeriesType.Bar,
        },
        [RouterCostType.Actual]: {
          color: ChartColorToken.Scale1,
          label: "Catalog cost",
          type: ChartSeriesType.Bar,
        },
        [SAVINGS_KEY]: {
          color: ChartColorToken.Green,
          label: `Saved vs ${comparisonModel}`,
          type: ChartSeriesType.Bar,
        },
      };
  const comparisonPriced = !isComparisonUnpriced(current);
  const savings = LoadState.map(current, ({ values }) => rangeSavings(values));
  const percentChange = LoadState.map(current, previous, (now, before) => {
    const nowSavings = rangeSavings(now.values);
    return nowSavings == null ? null : periodPercentChange(nowSavings, rangeSavings(before.values));
  });

  const { drillDownModal, onClickDataPoint } = useRouterCostDrillDown({ granularity, range });

  return (
    <ChartCard
      chartId="router_cost_breakdown"
      sources={ROUTER_SOURCE_MARK}
      className={className}
      title="Router cost savings"
      subtitle={
        view === RouterCostView.Trend
          ? `Estimated API cost vs ${comparisonModel}. Subscription requests contribute $0.`
          : `Each bar is the larger of catalog cost and ${comparisonModel} cost, split into catalog cost and the saving or extra cost.`
      }
      headline={
        <RouterChartHeadline
          percentChange={percentChange}
          statistic={LoadState.map(savings, value =>
            value == null
              ? {}
              : {
                  total:
                    value >= 0
                      ? `${formatUSD(value)} saved`
                      : `${formatUSD(Math.abs(value))} extra`,
                },
          )}
        />
      }
      topRight={
        <ListogramSelector
          labels={COST_VIEW_LABELS}
          option={view}
          options={COST_VIEWS}
          setOption={setView}
        />
      }
    >
      <TimeChart
        onClickDataPoint={onClickDataPoint}
        categorical={view === RouterCostView.Breakdown}
        config={config}
        dependentKeys={
          !comparisonPriced
            ? ACTUAL_ONLY_KEYS
            : view === RouterCostView.Trend
              ? TREND_KEYS
              : BREAKDOWN_KEYS
        }
        formatValue={formatUSDCompact}
        granularity={granularity}
        legend
        rows={rows}
      />
      {drillDownModal}
    </ChartCard>
  );
}

const CUMULATIVE_KEY = "cumulative_savings";
const CUMULATIVE_KEYS = [CUMULATIVE_KEY] as const;

export function RouterCumulativeSavingsChart({ className, granularity, range }: SpendChartProps) {
  const comparisonModel = useComparisonLabel(range);
  const { current } = useCostSeries(granularity, range);
  const rows = useMemo(
    () =>
      LoadState.map(current, ({ values }) =>
        cumulativeSavings(costBuckets(values)).map(({ savings, time }) => ({
          [CUMULATIVE_KEY]: savings,
          [TIME_KEY]: time,
        })),
      ),
    [current],
  );

  const { drillDownModal, onClickDataPoint } = useRouterCostDrillDown({
    granularity,
    range,
    cumulative: true,
  });

  return (
    <ChartCard
      chartId="router_cumulative_savings"
      sources={ROUTER_SOURCE_MARK}
      className={className}
      title="Cumulative savings"
      subtitle={`Running total of catalog cost saved vs ${comparisonModel} across the selected time range. Below $0, routing has cost more so far.`}
    >
      {isComparisonUnpriced(current) ? (
        <UnpricedComparisonState comparisonModel={comparisonModel} />
      ) : isEmpty(rows) ? (
        <RouterConnectEmptyState message="Route requests through Weave Router to track cumulative savings." />
      ) : (
        <TimeChart
          onClickDataPoint={onClickDataPoint}
          config={{
            [CUMULATIVE_KEY]: {
              color: ChartColorToken.Green,
              label: `Cumulative savings vs ${comparisonModel}`,
              opacity: 0.3,
              type: ChartSeriesType.Area,
            },
          }}
          dependentKeys={CUMULATIVE_KEYS}
          formatValue={formatUSDCompact}
          granularity={granularity}
          rows={rows}
        />
      )}
      {drillDownModal}
    </ChartCard>
  );
}

const RATE_KEY = "savings_rate";

function formatSavingsRate(rate: number) {
  return `${rate.toFixed(1)}%`;
}
const RATE_KEYS = [RATE_KEY] as const;
const ZERO_REFERENCE_LINE = { type: "dependent" as const, value: 0 };

export function RouterSavingsRateChart({ className, granularity, range }: SpendChartProps) {
  const comparisonModel = useComparisonLabel(range);
  const { current, previous } = useCostSeries(granularity, range);
  const rows = useMemo(
    () =>
      LoadState.map(current, ({ values }) =>
        costBuckets(values).flatMap(bucket => {
          const rate = routerSavingsRate(bucket.actual, bucket.comparison);
          return rate == null ? [] : [{ [RATE_KEY]: rate, [TIME_KEY]: bucket.time }];
        }),
      ),
    [current],
  );
  const rate = LoadState.map(current, ({ values }) => rangeSavingsRate(values));
  // The spend-weighted range rate rather than a mean of bucket rates, so the line matches the headline.
  const referenceLines = LoadState.map(rate, value =>
    value == null
      ? [ZERO_REFERENCE_LINE]
      : [
          ZERO_REFERENCE_LINE,
          {
            dashed: true,
            label: `Overall ${formatSavingsRate(value)}`,
            side: "right" as const,
            type: "dependent" as const,
            value,
          },
        ],
  );
  const rateChange = LoadState.map(current, previous, (now, before) => {
    const nowRate = rangeSavingsRate(now.values);
    const beforeRate = rangeSavingsRate(before.values);
    return nowRate == null || beforeRate == null ? null : nowRate - beforeRate;
  });

  const { drillDownModal, onClickDataPoint } = useRouterCostDrillDown({ granularity, range });

  return (
    <ChartCard
      chartId="router_savings_rate"
      sources={ROUTER_SOURCE_MARK}
      className={className}
      title="Savings rate"
      subtitle={`Savings divided by comparison cost (${comparisonModel}) per bucket.`}
      headline={
        <RouterChartHeadline
          changeTooltip="Percentage-point change from the previous period"
          changeUnit="pp"
          percentChange={rateChange}
          statistic={LoadState.map(rate, value =>
            value == null ? {} : { total: formatSavingsRate(value) },
          )}
        />
      }
    >
      {isComparisonUnpriced(current) ? (
        <UnpricedComparisonState comparisonModel={comparisonModel} />
      ) : isEmpty(rows) ? (
        <RouterConnectEmptyState message="Route requests through Weave Router to track your savings rate." />
      ) : (
        <TimeChart
          onClickDataPoint={onClickDataPoint}
          config={{
            [RATE_KEY]: {
              color: ChartColorToken.Green,
              label: `Savings rate vs ${comparisonModel}`,
              type: ChartSeriesType.Bar,
            },
          }}
          categorical
          dependentKeys={RATE_KEYS}
          formatValue={formatSavingsRate}
          granularity={granularity}
          highlightedIndependentValue={latestCompleteBucket(
            (LoadState.unwrap(rows) ?? []).map(row => row[TIME_KEY]),
            range,
            displayGranularity(granularity),
          )}
          mutedBarColor={AccountChartColorToken.Gray}
          referenceLines={referenceLines}
          rows={rows}
        />
      )}
      {drillDownModal}
    </ChartCard>
  );
}

/**
 * Each maker's catalog cost summed over the range, largest first. Makers present only through
 * subscription-served ($0) requests stay in the list at $0.
 */
export function spendByMaker(points: readonly RouterMetricPoint[]) {
  const totals = new Map<RouterModelFamily, number>();
  for (const { group, value } of points) {
    if (group == null || group === "") continue;
    const family = modelFamily(group);
    totals.set(family, (totals.get(family) ?? 0) + value);
  }
  return [...totals]
    .map(([family, spend]) => ({ family, spend }))
    .sort((a, b) => b.spend - a.spend);
}

export function RouterSpendByMakerChart({
  className,
  range,
}: Omit<SpendChartProps, "granularity">) {
  const spend = useRouterMetricSeries({
    granularity: null,
    group: RouterMetricGroup.Model,
    range,
    type: RouterMetricType.ModelSpend,
  });
  const makerTotals = useMemo(
    () => LoadState.map(spend, ({ values }) => spendByMaker(values)),
    [spend],
  );
  const { drillDownModal, openDrillDown } = useRouterDrillDown({
    granularity: null,
    range,
    type: RouterMetricType.ModelSpend,
  });
  // A maker's row stands for several models, so its drill-down lists that maker's models.
  const openMaker = (family: RouterModelFamily) => {
    if (openDrillDown == null || !LoadState.isLoaded(spend)) return undefined;
    const models = [
      ...new Set(
        spend.value.values.flatMap(({ group }) =>
          group != null && group !== "" && modelFamily(group) === family ? [group] : [],
        ),
      ),
    ];
    return () => openDrillDown({ models });
  };

  return (
    <ChartCard
      chartId="router_spend_by_maker"
      sources={ROUTER_SOURCE_MARK}
      className={className}
      title="Catalog cost by model maker"
      subtitle="Catalog cost over the range by model maker. Subscription requests contribute $0."
    >
      <LoadStateWrapper
        state={makerTotals}
        loading={<Listogram.Loading rows={4} />}
        error={() => (
          <ErrorCard
            title="Couldn't load catalog cost by maker"
            description="Try refreshing the page."
          />
        )}
      >
        {totals =>
          totals.length === 0 ? (
            <RouterConnectEmptyState message="Route requests through Weave Router to see catalog cost by model maker." />
          ) : (
            <Listogram>
              <ul className="flex flex-col gap-1">
                {totals.map(({ family, spend: makerSpend }) => (
                  <li key={family}>
                    <Listogram.Row
                      formatValue={formatUSD}
                      maxValue={totals[0].spend}
                      onClick={openMaker(family)}
                      value={makerSpend}
                    >
                      <Text className="truncate text-body">{MODEL_FAMILY_LABEL[family]}</Text>
                    </Listogram.Row>
                  </li>
                ))}
              </ul>
            </Listogram>
          )
        }
      </LoadStateWrapper>
      {drillDownModal}
    </ChartCard>
  );
}
