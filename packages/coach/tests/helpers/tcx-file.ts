function isoOf(epochS: number): string {
  return new Date(epochS * 1_000).toISOString().replace(".000Z", "Z");
}

export function longTcx(startS: number, hours: number): string {
  const seconds = hours * 3_600;
  const parts = [
    `<?xml version="1.0" encoding="UTF-8"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2"><Activities><Activity Sport="Biking"><Id>${isoOf(startS)}</Id>`,
  ];
  for (let lapStart = 0; lapStart < seconds; lapStart += 600) {
    parts.push(
      `<Lap StartTime="${isoOf(startS + lapStart)}"><TotalTimeSeconds>600</TotalTimeSeconds><DistanceMeters>4200</DistanceMeters><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod><Track>`,
    );
    for (let at = lapStart; at < lapStart + 600; at += 1) {
      parts.push(
        `<Trackpoint><Time>${isoOf(startS + at)}</Time><Position><LatitudeDegrees>${(-46 + at * 1e-6).toFixed(7)}</LatitudeDegrees><LongitudeDegrees>${(-127 + at * 1e-6).toFixed(7)}</LongitudeDegrees></Position><AltitudeMeters>${100 + (at % 50)}.0</AltitudeMeters><DistanceMeters>${at * 7}.0</DistanceMeters><HeartRateBpm><Value>${120 + (at % 40)}</Value></HeartRateBpm><Cadence>${80 + (at % 15)}</Cadence><Extensions><ns3:TPX><ns3:Speed>7.0</ns3:Speed><ns3:Watts>${180 + (at % 60)}</ns3:Watts></ns3:TPX></Extensions></Trackpoint>`,
      );
    }
    parts.push("</Track></Lap>");
  }
  parts.push("</Activity></Activities></TrainingCenterDatabase>");
  return parts.join("");
}
