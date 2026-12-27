# Workout Review

## Canonical activity evidence

The activity list provides a bounded summary: `workoutId`, `sessionSequence`,
`isMultisport`, `sport`, `subSport`, `isTransition`, start/local date, elapsed/timer/
moving duration, and distance. Activity detail adds bounded `laps` with sequence,
start, elapsed/timer duration, and distance.

For a ride synced from intervals.icu, detail returns two lists. `laps` are the laps the
recording device marked. `intervals` are the intervals that intervals.icu detected, so
the two can differ in count and boundaries. Each is a table whose `columns` name what
that source recorded per row, such as average and max power, heart rate and cadence, or
it is `unavailable` with the reason.

These fields do not contain planned targets, plan compliance, load, or wellness. Power,
heart rate and cadence per lap or interval exist only in the columns returned. Do not
infer a missing value from lap timing or distance, and do not average rows to fill one.
When a row's `calculated` column names a value, the source recorded none and the app
averaged it from the ride's samples: say "calculated" beside that value.

## Multisport evidence

A recorded workout can contain more than three ordered sport and transition activities.
Summarize every same-`workoutId` activity in `sessionSequence` order. If detail is
requested for only one leg, say which legs were not detailed and do not use that leg
alone to judge the whole workout or change the next session.

## Show numbers — the cycling rows

Summary/detail table rows:

| Metric                   | Value                                                                          |
| ------------------------ | ------------------------------------------------------------------------------ |
| Date / start             | local date; local time only with timezone offset, otherwise UTC or unavailable |
| Sport                    | sport / sub-sport                                                              |
| Elapsed / timer / moving | hh:mm:ss / hh:mm:ss / hh:mm:ss                                                 |
| Distance                 | km                                                                             |
| Recorded workout         | session sequence; multisport / transition when applicable                      |

For Tier C, append only stream rows backed by requested channels:

| Metric             | Value |
| ------------------ | ----- |
| Mean / max power   | W     |
| Mean / max HR      | bpm   |
| Mean cadence       | rpm   |
| Min / max altitude | m     |

When bounded `laps` are present, the lap table columns are:

| Lap | Start (with timezone basis) | Elapsed | Timer | Distance |
| --- | --------------------------- | ------- | ----- | -------- |

When the returned table has them, append its power, heart rate and cadence columns in
this order: power avg / max / normalized (W), heart rate avg / max (bpm), cadence avg
(rpm). Title the table "Laps (device)" or "Intervals (intervals.icu)" so the athlete
knows which list it is, and show the other list only when asked.

Render nullable values as unavailable rather than zero.
