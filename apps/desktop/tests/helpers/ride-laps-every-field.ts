import type { IntervalStretch, LapDetail, Stretch } from "./ride-laps-fixture.js";

export interface ShownTable {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

function reader(values: readonly number[]): (index: number) => number {
  return (index) => {
    const value = values[index];
    if (value === undefined) throw new TypeError(`fixture value ${index} is missing`);
    return value;
  };
}

function lap(
  values: readonly number[],
  powerZoneS: readonly number[],
  heartRateZoneS: readonly number[],
): Stretch {
  const at = reader(values);
  return {
    seconds: at(0),
    elapsedSeconds: at(1),
    meters: at(2),
    averagePowerW: at(3),
    maxPowerW: at(4),
    averageHeartRateBpm: at(5),
    maxHeartRateBpm: at(6),
    detail: {
      weightedPowerW: at(7),
      minHeartRateBpm: at(8),
      averageCadenceRpm: at(9),
      maxCadenceRpm: at(10),
      averageSpeedKmh: at(11),
      maxSpeedKmh: at(12),
      workKj: at(13),
      calories: at(14),
      ascentM: at(15),
      descentM: at(16),
      averageAltitudeM: at(17),
      minAltitudeM: at(18),
      maxAltitudeM: at(19),
      averageGradePct: at(20),
      steepestClimbPct: at(21),
      steepestDescentPct: at(22),
      leftLegPct: at(23),
      averageTemperatureC: at(24),
      maxTemperatureC: at(25),
      powerZoneS,
      heartRateZoneS,
    },
  };
}

function wholePercentStoredAsHundredths(fraction: number): number {
  return Math.round(fraction * 100) / 100;
}

function interval(
  type: IntervalStretch["type"],
  label: string,
  syncedAs: NonNullable<LapDetail["intensity"]>,
  values: readonly number[],
  onlyOnIntervals: readonly number[],
  derived: readonly number[],
): IntervalStretch {
  const at = reader(values);
  const icu = reader(onlyOnIntervals);
  const more = reader(derived);
  const rightLegShare = more(10);
  return {
    type,
    label,
    seconds: at(0),
    elapsedSeconds: at(1),
    meters: at(2),
    averagePowerW: at(3),
    maxPowerW: at(4),
    averageHeartRateBpm: at(5),
    maxHeartRateBpm: at(6),
    extra: {
      weighted_average_watts: at(7),
      min_heartrate: at(8),
      average_cadence: at(9),
      max_cadence: at(10),
      average_speed: at(11) / 3.6,
      max_speed: at(12) / 3.6,
      joules: at(13) * 1_000,
      total_elevation_gain: at(14),
      min_watts: icu(0),
      intensity: icu(1),
      average_watts_kg: icu(2),
      zone: icu(3),
      min_cadence: icu(4),
      min_speed: icu(5),
      joules_above_ftp: icu(6),
      training_load: icu(7),
      min_altitude: icu(8),
      max_altitude: icu(9),
      average_torque: icu(10),
      max_torque: icu(11),
      min_torque: icu(12),
      wbal_start: icu(13),
      wbal_end: icu(14),
      max_watts_kg: more(0),
      zone_min_watts: more(1),
      zone_max_watts: more(2),
      w5s_variability: more(3),
      decoupling: more(4),
      strain_score: more(5),
      ss_cp: more(6),
      ss_w_prime: more(7),
      ss_p_max: more(8),
      average_gradient: more(9),
      avg_lr_balance: rightLegShare,
      average_stride: more(11),
      average_step_length: more(12),
    },
    detail: {
      intensity: syncedAs,
      weightedPowerW: at(7),
      minHeartRateBpm: at(8),
      averageCadenceRpm: at(9),
      maxCadenceRpm: at(10),
      averageSpeedKmh: at(11),
      maxSpeedKmh: at(12),
      workKj: at(13),
      ascentM: at(14),
      averageGradePct: wholePercentStoredAsHundredths(more(9)),
      leftLegPct: rightLegShare,
    },
  };
}

function shown(columns: string, ...rows: readonly string[]): ShownTable {
  return { columns: columns.split(" "), rows: rows.map((row) => row.split("|")) };
}

export const EVERY_FIELD_LAPS: readonly Stretch[] = [
  lap(
    [
      600, 600, 5020, 152, 312, 118, 134, 158, 92, 86, 104, 30.1, 41.2, 91, 91, 22, 18, 331, 326,
      338, 0.1, 3.2, -2.8, 51, 16, 17,
    ],
    [150, 390, 60, 0, 0, 0],
    [420, 180, 0, 0, 0],
  ),
  lap(
    [
      300, 300, 2910, 243, 281, 149, 156, 244, 131, 91, 99, 34.9, 38, 73, 73, 6, 4, 333, 330, 336,
      0.1, 1.9, -1.2, 52, 16, 17,
    ],
    [0, 5, 35, 255, 5, 0],
    [0, 40, 200, 60, 0],
  ),
  lap(
    [
      180, 180, 1310, 128, 196, 136, 152, 131, 124, 82, 93, 26.2, 31.5, 23, 23, 2, 5, 331, 328, 334,
      -0.2, 1.1, -2, 50, 17, 17,
    ],
    [130, 50, 0, 0, 0, 0],
    [20, 120, 40, 0, 0],
  ),
  lap(
    [
      300, 300, 2940, 245, 290, 153, 159, 246, 137, 91, 98, 35.3, 38.4, 74, 74, 5, 6, 330, 327, 334,
      0, 1.6, -1.5, 52, 17, 17,
    ],
    [0, 0, 30, 262, 8, 0],
    [0, 25, 185, 90, 0],
  ),
  lap(
    [
      180, 200, 1280, 126, 188, 139, 155, 129, 127, 81, 92, 25.6, 30.9, 23, 23, 3, 3, 329, 327, 332,
      0, 1.2, -1.4, 50, 17, 18,
    ],
    [135, 45, 0, 0, 0, 0],
    [10, 110, 60, 0, 0],
  ),
  lap(
    [
      300, 300, 2930, 246, 296, 156, 162, 247, 141, 90, 99, 35.2, 38.9, 74, 74, 6, 4, 331, 328, 335,
      0.1, 1.8, -1.3, 53, 17, 18,
    ],
    [0, 0, 25, 255, 12, 8],
    [0, 10, 150, 130, 10],
  ),
  lap(
    [
      540, 540, 4050, 139, 232, 128, 150, 144, 112, 84, 97, 27, 36.8, 75, 75, 14, 20, 330, 325, 336,
      -0.1, 2.4, -3.1, 51, 17, 18,
    ],
    [330, 200, 10, 0, 0, 0],
    [300, 200, 40, 0, 0],
  ),
];

export const EVERY_FIELD_INTERVALS: readonly IntervalStretch[] = [
  interval(
    "RECOVERY",
    "Warm-up",
    "warmup",
    [592, 592, 4950, 151, 312, 118, 134, 157, 92, 86, 104, 30.1, 41.2, 89, 22],
    [0, 56, 2.1, 2, 0, 0, 0, 5, 326, 338, 16.8, 41, 0, 20000, 19600],
    [4.33, 147, 199, 0.0183, -3.2147, 9.812, 9.603, 0.204, 0.005, 0.0041, 49, 2.918, 2921.4],
  ),
  interval(
    "WORK",
    "Sweet spot 1",
    "active",
    [310, 310, 3000, 242, 281, 149, 156, 244, 131, 91, 99, 34.8, 38, 75, 6],
    [196, 90, 3.4, 4, 78, 8.388889, 1000, 7, 330, 336, 25.4, 32.1, 19, 19600, 17900],
    [3.9, 240, 279, 0.0061, 2.094, 8.613, 8.107, 0.502, 0.004, 0.0312, 50, 3.187, 3189.6],
  ),
  interval(
    "RECOVERY",
    "Recovery",
    "recovery",
    [176, 176, 1280, 127, 196, 136, 152, 130, 124, 82, 93, 26.2, 31.5, 22, 2],
    [64, 47, 1.8, 1, 51, 5.111111, 0, 1, 328, 334, 14.8, 24, 7.2, 17900, 19400],
    [2.72, 0, 146, 0.0238, -6.4302, 2.104, 2.102, 0.002, 0, 0.0011, 48, 2.663, 2665.2],
  ),
  interval(
    "WORK",
    "Sweet spot 2",
    "active",
    [304, 304, 2980, 245, 290, 153, 159, 246, 137, 91, 98, 35.3, 38.4, 74, 5],
    [201, 91, 3.4, 4, 80, 8.611111, 1000, 7, 327, 334, 25.7, 33, 19.8, 19400, 17600],
    [4.03, 240, 279, 0.0069, 2.806, 8.731, 8.214, 0.512, 0.005, 0.0017, 50, 3.233, 3234.1],
  ),
  interval(
    "RECOVERY",
    "Recovery",
    "recovery",
    [176, 196, 1260, 126, 188, 139, 155, 129, 127, 81, 92, 25.6, 30.9, 22, 3],
    [0, 47, 1.8, 1, 0, 0, 0, 1, 327, 332, 14.9, 23.1, 0, 17600, 19200],
    [2.61, 0, 146, 0.0262, -5.871, 2.011, 2.009, 0.002, 0, 0.0008, 48, 2.633, 2636.8],
  ),
  interval(
    "WORK",
    "Sweet spot 3",
    "active",
    [304, 304, 2970, 246, 296, 156, 162, 247, 141, 90, 99, 35.2, 38.9, 75, 6],
    [204, 92, 3.4, 4, 79, 8.555556, 1000, 7, 328, 335, 26.1, 34.2, 20.1, 19200, 17300],
    [4.11, 240, 279, 0.0058, 3.418, 8.902, 8.287, 0.609, 0.006, 0.0021, 51, 3.259, 3261.3],
  ),
  interval(
    "RECOVERY",
    "Cool-down",
    "cooldown",
    [538, 538, 4030, 139, 232, 128, 150, 144, 112, 84, 97, 27, 36.8, 75, 14],
    [38, 52, 1.9, 1, 44, 3.472222, 0, 4, 325, 336, 15.8, 30.4, 4.1, 17300, 19800],
    [3.22, 0, 146, 0.0187, -4.063, 7.412, 7.304, 0.107, 0.001, -0.0208, 49, 2.679, 2680.9],
  ),
];

export const EVERY_FIELD_LAP_TABLE: ShownTable = shown(
  "timeS avgPowerW avgHeartRateBpm distanceM startS maxPowerW maxHeartRateBpm weightedPowerW elapsedS minHeartRateBpm avgCadenceRpm maxCadenceRpm avgSpeedMps maxSpeedMps workKj calories ascentM descentM avgAltitudeM minAltitudeM maxAltitudeM avgGradePct maxUpGradePct maxDownGradePct leftBalancePct avgTemperatureC maxTemperatureC power-zone-1 power-zone-2 power-zone-3 power-zone-4 power-zone-5 power-zone-6 heart-rate-zone-1 heart-rate-zone-2 heart-rate-zone-3 heart-rate-zone-4 heart-rate-zone-5",
  "10:00|152|118|5.02|0:00:00|312|134|158|10:00|92|86|104|30.1|41.2|91|91|22|18|331|326|338|0.1|3.2|-2.8|51|16|17|2:30|6:30|1:00|0:00|0:00|0:00|7:00|3:00|0:00|0:00|0:00",
  "5:00|243|149|2.91|0:10:00|281|156|244|5:00|131|91|99|34.9|38.0|73|73|6|4|333|330|336|0.1|1.9|-1.2|52|16|17|0:00|0:05|0:35|4:15|0:05|0:00|0:00|0:40|3:20|1:00|0:00",
  "3:00|128|136|1.31|0:15:00|196|152|131|3:00|124|82|93|26.2|31.5|23|23|2|5|331|328|334|-0.2|1.1|-2.0|50|17|17|2:10|0:50|0:00|0:00|0:00|0:00|0:20|2:00|0:40|0:00|0:00",
  "5:00|245|153|2.94|0:18:00|290|159|246|5:00|137|91|98|35.3|38.4|74|74|5|6|330|327|334|0.0|1.6|-1.5|52|17|17|0:00|0:00|0:30|4:22|0:08|0:00|0:00|0:25|3:05|1:30|0:00",
  "3:00|126|139|1.28|0:23:00|188|155|129|3:20|127|81|92|25.6|30.9|23|23|3|3|329|327|332|0.0|1.2|-1.4|50|17|18|2:15|0:45|0:00|0:00|0:00|0:00|0:10|1:50|1:00|0:00|0:00",
  "5:00|246|156|2.93|0:26:20|296|162|247|5:00|141|90|99|35.2|38.9|74|74|6|4|331|328|335|0.1|1.8|-1.3|53|17|18|0:00|0:00|0:25|4:15|0:12|0:08|0:00|0:10|2:30|2:10|0:10",
  "9:00|139|128|4.05|0:31:20|232|150|144|9:00|112|84|97|27.0|36.8|75|75|14|20|330|325|336|-0.1|2.4|-3.1|51|17|18|5:30|3:20|0:10|0:00|0:00|0:00|5:00|3:20|0:40|0:00|0:00",
);

export const EVERY_FIELD_INTERVAL_TABLE: ShownTable = shown(
  "timeS avgPowerW avgHeartRateBpm type name distanceM startS maxPowerW maxHeartRateBpm weightedPowerW elapsedS minPowerW intensityPct powerToWeightWkg maxPowerToWeightWkg powerZone powerZoneFromW powerZoneToW powerVariabilityPct minHeartRateBpm decouplingPct avgCadenceRpm maxCadenceRpm minCadenceRpm avgSpeedMps maxSpeedMps minSpeedMps workKj workAboveFtpKj load strainScore strainFromCp strainFromWPrime strainFromPMax ascentM minAltitudeM maxAltitudeM avgGradePct leftBalancePct avgTorqueNm maxTorqueNm minTorqueNm wbalStartKj wbalEndKj avgStrideM avgStepLengthM",
  "9:52|151|118|Recovery|Warm-up|4.95|0:00:00|312|134|157|9:52|0|56|2.1|4.3|2|147|199|1.8|92|-3.2|86|104|0|30.1|41.2|0.0|89|0|5|9.8|9.6|0.2|0.0|22|326|338|0.4|51|16.8|41.0|0.0|20.0|19.6|2.92|2.92",
  "5:10|242|149|Work|Sweet spot 1|3.00|0:09:52|281|156|244|5:10|196|90|3.4|3.9|4|240|279|0.6|131|2.1|91|99|78|34.8|38.0|30.2|75|1|7|8.6|8.1|0.5|0.0|6|330|336|3.1|50|25.4|32.1|19.0|19.6|17.9|3.19|3.19",
  "2:56|127|136|Recovery|Recovery|1.28|0:15:02|196|152|130|2:56|64|47|1.8|2.7|1|0|146|2.4|124|-6.4|82|93|51|26.2|31.5|18.4|22|0|1|2.1|2.1|0.0|0.0|2|328|334|0.1|52|14.8|24.0|7.2|17.9|19.4|2.66|2.67",
  "5:04|245|153|Work|Sweet spot 2|2.98|0:17:58|290|159|246|5:04|201|91|3.4|4.0|4|240|279|0.7|137|2.8|91|98|80|35.3|38.4|31.0|74|1|7|8.7|8.2|0.5|0.0|5|327|334|0.2|50|25.7|33.0|19.8|19.4|17.6|3.23|3.23",
  "2:56|126|139|Recovery|Recovery|1.26|0:23:02|188|155|129|3:16|0|47|1.8|2.6|1|0|146|2.6|127|-5.9|81|92|0|25.6|30.9|0.0|22|0|1|2.0|2.0|0.0|0.0|3|327|332|0.1|52|14.9|23.1|0.0|17.6|19.2|2.63|2.64",
  "5:04|246|156|Work|Sweet spot 3|2.97|0:26:18|296|162|247|5:04|204|92|3.4|4.1|4|240|279|0.6|141|3.4|90|99|79|35.2|38.9|30.8|75|1|7|8.9|8.3|0.6|0.0|6|328|335|0.2|49|26.1|34.2|20.1|19.2|17.3|3.26|3.26",
  "8:58|139|128|Recovery|Cool-down|4.03|0:31:22|232|150|144|8:58|38|52|1.9|3.2|1|0|146|1.9|112|-4.1|84|97|44|27.0|36.8|12.5|75|0|4|7.4|7.3|0.1|0.0|14|325|336|-2.1|51|15.8|30.4|4.1|17.3|19.8|2.68|2.68",
);

export const SYNCED_INTERVAL_TABLE: ShownTable = shown(
  "timeS avgPowerW avgHeartRateBpm type distanceM startS maxPowerW maxHeartRateBpm weightedPowerW elapsedS minHeartRateBpm avgCadenceRpm maxCadenceRpm avgSpeedMps maxSpeedMps workKj ascentM avgGradePct leftBalancePct",
  "9:52|151|118|Warm-up|4.95|0:00:00|312|134|157|9:52|92|86|104|30.1|41.2|89|22|0.0|51",
  "5:10|242|149|Work|3.00|0:09:52|281|156|244|5:10|131|91|99|34.8|38.0|75|6|3.0|50",
  "2:56|127|136|Recovery|1.28|0:15:02|196|152|130|2:56|124|82|93|26.2|31.5|22|2|0.0|52",
  "5:04|245|153|Work|2.98|0:17:58|290|159|246|5:04|137|91|98|35.3|38.4|74|5|0.0|50",
  "2:56|126|139|Recovery|1.26|0:23:02|188|155|129|3:16|127|81|92|25.6|30.9|22|3|0.0|52",
  "5:04|246|156|Work|2.97|0:26:18|296|162|247|5:04|141|90|99|35.2|38.9|75|6|0.0|49",
  "8:58|139|128|Cool-down|4.03|0:31:22|232|150|144|8:58|112|84|97|27.0|36.8|75|14|-2.0|51",
);

export const CALCULATED_LAP_TABLE: ShownTable = shown(
  "timeS avgPowerW avgHeartRateBpm distanceM startS maxPowerW maxHeartRateBpm elapsedS",
  "10:00|152*|118*|5.02|0:00:00|312*|134*|10:00",
  "5:00|243*|149*|2.91|0:10:00|281*|156*|5:00",
  "3:00|128*|136*|1.31|0:15:00|196*|152*|3:00",
  "5:00|245*|153*|2.94|0:18:00|290*|159*|5:00",
  "3:00|126*|139*|1.28|0:23:00|188*|155*|3:20",
  "5:00|246*|156*|2.93|0:26:20|296*|162*|5:00",
  "9:00|139*|128*|4.05|0:31:20|232*|150*|9:00",
);
