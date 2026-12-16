import { SignalRecommendation, SimResult, SimTimePoint, TrafficRecord } from '../types';
import { SATURATION_FLOW_PER_LANE_VPM } from './trafficAnalytics';

export function runQueueSimulation(
  records: TrafficRecord[],
  recommendation: SignalRecommendation
): SimResult {
  const intersectionId = recommendation.intersection_id;
  const filtered = records.filter((r) => r.intersection_id === intersectionId);

  // Group records by timestamp
  const timeMap: Record<string, TrafficRecord[]> = {};
  filtered.forEach((r) => {
    if (!timeMap[r.timestamp]) timeMap[r.timestamp] = [];
    timeMap[r.timestamp].push(r);
  });

  const timestamps = Object.keys(timeMap).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );

  let beforeTotalDelaySum = 0;
  let afterTotalDelaySum = 0;
  let beforeMaxQueue = 0;
  let afterMaxQueue = 0;
  let beforeTotalThroughput = 0;
  let afterTotalThroughput = 0;

  const currentTiming = recommendation.current_timing;
  const recTiming = recommendation.recommended_timing;

  // Per-approach queues: aggregate capacity is identical when total
  // green is constant, so delay must be computed per approach and
  // demand-weighted, otherwise reallocation can never change anything.
  const beforeQueues = new Map<string, number>();
  const afterQueues = new Map<string, number>();
  const timeSeries: SimTimePoint[] = [];
  let beforeCumDelay = 0;
  let afterCumDelay = 0;

  timestamps.forEach((time) => {
    const approachesData = timeMap[time];
    let totalDemandVpm = 0;
    let beforeWeightedDelay = 0;
    let afterWeightedDelay = 0;
    let beforeThroughput = 0;
    let afterThroughput = 0;
    let beforeQueueTotal = 0;
    let afterQueueTotal = 0;

    // Delay: uniform + log overflow term (still differentiates
    // saturated approaches without exploding) + queue term per lane.
    const stepDelay = (vc: number, queue: number, lanes: number) =>
      18 + 55 * Math.log1p(vc) + Math.min(45, (queue / lanes) * 1.2);

    approachesData.forEach((app) => {
      const demand = app.vehicles_per_minute;
      totalDemandVpm += demand;
      const lanes = app.lanes || 2;
      const maxSatFlow = lanes * SATURATION_FLOW_PER_LANE_VPM;
      const appKey = `${app.approach.toLowerCase()}_green` as keyof typeof currentTiming;
      const beforeGreen = (currentTiming[appKey] as number) || 26;
      const afterGreen = (recTiming[appKey] as number) || 32;
      const beforeCapacity = maxSatFlow * (beforeGreen / currentTiming.total_cycle_sec);
      const afterCapacity = maxSatFlow * (afterGreen / recTiming.total_cycle_sec);

      // Queue discharges when capacity exceeds demand (previous code
      // only ever grew it) and is capped at approach storage
      // (~20 vehicles per lane of visible approach); excess demand is
      // unserved, not an infinitely long queue.
      const storageCap = lanes * 20;
      const beforeQueue = Math.min(
        storageCap,
        Math.max(0, (beforeQueues.get(app.approach) ?? 0) + demand - beforeCapacity),
      );
      const afterQueue = Math.min(
        storageCap,
        Math.max(0, (afterQueues.get(app.approach) ?? 0) + demand - afterCapacity),
      );
      beforeQueues.set(app.approach, beforeQueue);
      afterQueues.set(app.approach, afterQueue);
      beforeQueueTotal += beforeQueue;
      afterQueueTotal += afterQueue;

      beforeWeightedDelay += demand * stepDelay(demand / Math.max(1, beforeCapacity), beforeQueue, lanes);
      afterWeightedDelay += demand * stepDelay(demand / Math.max(1, afterCapacity), afterQueue, lanes);
      beforeThroughput += Math.min(demand, beforeCapacity + Math.min(10, beforeQueue * 0.2));
      afterThroughput += Math.min(demand, afterCapacity + Math.min(10, afterQueue * 0.2));
    });

    const beforeStepDelay = totalDemandVpm ? beforeWeightedDelay / totalDemandVpm : 0;
    const afterStepDelay = totalDemandVpm ? afterWeightedDelay / totalDemandVpm : 0;
    beforeCumDelay += beforeStepDelay;
    afterCumDelay += afterStepDelay;
    beforeMaxQueue = Math.max(beforeMaxQueue, Math.round(beforeQueueTotal));
    afterMaxQueue = Math.max(afterMaxQueue, Math.round(afterQueueTotal));
    beforeTotalDelaySum += Math.round(beforeStepDelay);
    afterTotalDelaySum += Math.round(afterStepDelay);
    beforeTotalThroughput += Math.round(beforeThroughput);
    afterTotalThroughput += Math.round(afterThroughput);

    timeSeries.push({
      time,
      before_delay_sec: Math.round(beforeCumDelay),
      after_delay_sec: Math.round(afterCumDelay),
      before_queue_veh: Math.round(beforeQueueTotal),
      after_queue_veh: Math.round(afterQueueTotal),
      before_throughput_vpm: Math.round(beforeThroughput),
      after_throughput_vpm: Math.round(afterThroughput),
    });
  });

  const numPoints = Math.max(1, timestamps.length);
  const beforeAvgDelaySec = Math.round(beforeTotalDelaySum / numPoints);
  const afterAvgDelaySec = Math.round(afterTotalDelaySum / numPoints);

  const delayChangePct = Number((((afterAvgDelaySec - beforeAvgDelaySec) / Math.max(1, beforeAvgDelaySec)) * 100).toFixed(1));
  const queueChangePct = Number((((afterMaxQueue - beforeMaxQueue) / Math.max(1, beforeMaxQueue)) * 100).toFixed(1));

  const beforeAvgThroughput = Math.round(beforeTotalThroughput / numPoints);
  const afterAvgThroughput = Math.round(afterTotalThroughput / numPoints);
  const throughputChangePct = Number((((afterAvgThroughput - beforeAvgThroughput) / Math.max(1, beforeAvgThroughput)) * 100).toFixed(1));

  return {
    intersection_id: intersectionId,
    intersection_name: recommendation.intersection_name,
    before_avg_delay_sec: beforeAvgDelaySec,
    after_avg_delay_sec: afterAvgDelaySec,
    delay_change_pct: delayChangePct,
    before_max_queue_veh: beforeMaxQueue,
    after_max_queue_veh: afterMaxQueue,
    queue_change_pct: queueChangePct,
    before_throughput_vpm: beforeAvgThroughput,
    after_throughput_vpm: afterAvgThroughput,
    throughput_change_pct: throughputChangePct,
    timeSeries,
  };
}
