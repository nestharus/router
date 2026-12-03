import { RouterCostType, type RouterMetricPoint } from "../../data/metricSeries";
import { routerSavingsRate } from "../../tools/routerCost";

export interface CostBucket {
  actual: number;
  /** Null when the comparison model couldn't be priced, which is different from a $0 comparison. */
  comparison: number | null;
  time: number;
}

/** Catalog and comparison cost per bucket, oldest first. */
export function costBuckets(points: readonly RouterMetricPoint[]): CostBucket[] {
  const byTime = new Map<number, CostBucket>();
  for (const { group, time, value } of points) {
    const bucketTime = time == null ? 0 : new Date(time).getTime();
    const bucket = byTime.get(bucketTime) ?? { actual: 0, comparison: null, time: bucketTime };
    if (group === RouterCostType.Actual) bucket.actual += value;
    else if (group === RouterCostType.Comparison)
      bucket.comparison = (bucket.comparison ?? 0) + value;
    byTime.set(bucketTime, bucket);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** Range totals; the comparison is null when no bucket could be priced against the comparison model. */
export function costTotals(points: readonly RouterMetricPoint[]) {
  return costBuckets(points).reduce<{ actual: number; comparison: number | null }>(
    (sum, { actual, comparison }) => ({
      actual: sum.actual + actual,
      comparison: comparison == null ? sum.comparison : (sum.comparison ?? 0) + comparison,
    }),
    { actual: 0, comparison: null },
  );
}

/** Comparison cost minus catalog cost over the range; null when the comparison couldn't be priced. */
export function rangeSavings(points: readonly RouterMetricPoint[]) {
  const priced = costBuckets(points).filter(bucket => bucket.comparison != null);
  if (priced.length === 0) return null;
  return priced.reduce((sum, { actual, comparison }) => sum + (comparison ?? 0) - actual, 0);
}

export function rangeSavingsRate(points: readonly RouterMetricPoint[]) {
  const priced = costBuckets(points).filter(bucket => bucket.comparison != null);
  if (priced.length === 0) return null;
  return routerSavingsRate(
    priced.reduce((sum, bucket) => sum + bucket.actual, 0),
    priced.reduce((sum, bucket) => sum + (bucket.comparison ?? 0), 0),
  );
}

/** Running savings across the priced buckets, oldest first. */
export function cumulativeSavings(buckets: readonly CostBucket[]) {
  let running = 0;
  return buckets.flatMap(({ actual, comparison, time }) => {
    if (comparison == null) return [];
    running += comparison - actual;
    return [{ savings: running, time }];
  });
}
