"use client";

import { useMemo, useState } from "react";

import { RouterBilling, type RouterMetricPoint, RouterMetricType } from "../../data/metricSeries";
import { useRouterDrillDown } from "../../data/useRouterDrillDown";
import { useRouterMetricSeries } from "../../data/useRouterMetricSeries";
import { ChartColorToken } from "../../tools/chartColors/palette";
import { LoadState } from "../../tools/LoadState";
import { ChartSeriesType } from "../Chart/types";
import { ChartCard } from "../ChartCard";
import { ListogramSelector } from "../Listogram";
import { previousRange } from "../RouterCharts/chartRange";
import { TIME_KEY } from "../RouterCharts/timeSeriesKey";
import { periodPercentChange, RouterChartHeadline } from "../RouterCharts/RouterChartHeadline";
import { ROUTER_SOURCE_MARK } from "../RouterCharts/routerSourceMark";
import { RouterConnectEmptyState } from "../RouterConnectEmptyState";
import { TimeChart, isEmpty, type SpendChartProps } from "./SpendChartCommon";

const PER_REQUEST_KEY = "cost_per_request";
// Cost per request is often a fraction of a cent, which a two-decimal currency format rounds to $0.00.
const USD_PER_REQUEST_FORMATTER = new Intl.NumberFormat(undefined, {
  currency: "USD",
  maximumSignificantDigits: 3,
  style: "currency",
});
const formatUSDPerRequest = (value: number) => USD_PER_REQUEST_FORMATTER.format(value);
const PER_REQUEST_KEYS = [PER_REQUEST_KEY] as const;

function totalByTime(points: readonly RouterMetricPoint[]) {
  const totals = new Map<number, number>();
  for (const { time, value } of points) {
    const bucket = time == null ? 0 : new Date(time).getTime();
    totals.set(bucket, (totals.get(bucket) ?? 0) + value);
  }
  return totals;
}

// A bucket at least this many times the range's median cost per request is marked as unusual.
const UNUSUAL_BUCKET_RATIO = 1.5;
// Fewer buckets than this give the median too little to stand for "usual".
const MIN_BUCKETS_FOR_UNUSUAL = 4;

/** Spend over requests for the whole range, so busy buckets weigh more than quiet ones. */
function rangeCostPerRequest(
  spend: readonly RouterMetricPoint[],
  requests: readonly RouterMetricPoint[],
) {
  const count = requests.reduce((sum, { value }) => sum + value, 0);
  return count === 0 ? null : spend.reduce((sum, { value }) => sum + value, 0) / count;
}

/** Buckets to annotate as unusual, each with its cost per request as a multiple of the range median. */
export function unusualCostPerRequestBuckets(rows: readonly { ratio: number; time: number }[]) {
  if (rows.length < MIN_BUCKETS_FOR_UNUSUAL) return [];
  const sorted = rows.map(({ ratio }) => ratio).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const usual =
    sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
  if (usual <= 0) return [];
  return rows.flatMap(({ ratio, time }) =>
    ratio >= usual * UNUSUAL_BUCKET_RATIO ? [{ multiple: ratio / usual, time }] : [],
  );
}

enum CostPerRequestScope {
  All = "all",
  PayPerUse = "pay_per_use",
}

const COST_PER_REQUEST_SCOPES = [CostPerRequestScope.All, CostPerRequestScope.PayPerUse] as const;

const COST_PER_REQUEST_SCOPE_LABELS: Record<CostPerRequestScope, string> = {
  [CostPerRequestScope.All]: "All requests",
  [CostPerRequestScope.PayPerUse]: "Pay-per-use only",
};

const COST_PER_REQUEST_SCOPE_SUBTITLES: Record<CostPerRequestScope, string> = {
  [CostPerRequestScope.All]:
    "Catalog cost divided by requests, per bucket. Subscription-served requests count as $0.",
  [CostPerRequestScope.PayPerUse]:
    "Catalog cost divided by API requests per bucket, excluding subscription requests.",
};

export function RouterCostPerRequestChart({ className, granularity, range }: SpendChartProps) {
  const [scope, setScope] = useState(CostPerRequestScope.All);
  // Pay-per-use leaves out subscription-served requests, which count as $0 and pull the figure down.
  const billing = scope === CostPerRequestScope.PayPerUse ? RouterBilling.API : undefined;
  const previousWindow = useMemo(() => previousRange(range), [range]);
  const shared = { billing, granularity };
  const spend = useRouterMetricSeries({
    ...shared,
    range,
    type: RouterMetricType.ModelSpend,
  });
  const requests = useRouterMetricSeries({
    ...shared,
    range,
    type: RouterMetricType.ModelUsage,
  });
  const previousSpend = useRouterMetricSeries({
    ...shared,
    range: previousWindow,
    type: RouterMetricType.ModelSpend,
  });
  const previousRequests = useRouterMetricSeries({
    ...shared,
    range: previousWindow,
    type: RouterMetricType.ModelUsage,
  });
  const rows = useMemo(
    () =>
      LoadState.map(spend, requests, (spendSeries, requestSeries) => {
        const requestTotals = totalByTime(requestSeries.values);
        return [...totalByTime(spendSeries.values)]
          .filter(([time]) => (requestTotals.get(time) ?? 0) > 0)
          .sort(([a], [b]) => a - b)
          .map(([time, value]) => ({ ratio: value / requestTotals.get(time)!, time }));
      }),
    [requests, spend],
  );
  const chartRows = LoadState.map(rows, values =>
    values.map(({ ratio, time }) => ({ [PER_REQUEST_KEY]: ratio, [TIME_KEY]: time })),
  );
  const annotations = unusualCostPerRequestBuckets(LoadState.unwrap(rows) ?? []).map(
    ({ multiple, time }) => ({
      dependentKey: PER_REQUEST_KEY,
      independentValue: time,
      label: `${multiple.toFixed(1)}× median`,
    }),
  );
  const average = LoadState.map(spend, requests, (spendSeries, requestSeries) =>
    rangeCostPerRequest(spendSeries.values, requestSeries.values),
  );
  const percentChange = LoadState.map(
    spend,
    requests,
    previousSpend,
    previousRequests,
    (spendSeries, requestSeries, previousSpendSeries, previousRequestSeries) => {
      const now = rangeCostPerRequest(spendSeries.values, requestSeries.values);
      return now == null
        ? null
        : periodPercentChange(
            now,
            rangeCostPerRequest(previousSpendSeries.values, previousRequestSeries.values),
          );
    },
  );

  const { drillDownModal, openDrillDown } = useRouterDrillDown({
    billing,
    granularity,
    range,
    type: RouterMetricType.ModelSpend,
  });
  const onClickDataPoint =
    openDrillDown == null ? undefined : (time: number) => openDrillDown({ bucketStart: time });

  return (
    <ChartCard
      chartId="router_cost_per_request"
      sources={ROUTER_SOURCE_MARK}
      className={className}
      title="Cost per request"
      subtitle={COST_PER_REQUEST_SCOPE_SUBTITLES[scope]}
      topRight={
        <ListogramSelector
          labels={COST_PER_REQUEST_SCOPE_LABELS}
          option={scope}
          options={COST_PER_REQUEST_SCOPES}
          setOption={setScope}
        />
      }
      headline={
        <RouterChartHeadline
          invertChangeColor
          percentChange={percentChange}
          statistic={LoadState.map(average, value =>
            value == null ? {} : { total: formatUSDPerRequest(value) },
          )}
        />
      }
    >
      {isEmpty(chartRows) ? (
        <RouterConnectEmptyState message="Route requests through Weave Router to track cost per request." />
      ) : (
        <TimeChart
          onClickDataPoint={onClickDataPoint}
          allowDependentTickDecimals
          annotations={annotations}
          config={{
            [PER_REQUEST_KEY]: {
              color: ChartColorToken.Scale1,
              label: "Cost per request",
              type: ChartSeriesType.Line,
            },
          }}
          dependentKeys={PER_REQUEST_KEYS}
          formatValue={formatUSDPerRequest}
          granularity={granularity}
          rows={chartRows}
        />
      )}
      {drillDownModal}
    </ChartCard>
  );
}
