/**
 * A synthetic intervals.icu activity-list row for a ride the athlete typed in by hand (a manual
 * activity): a time and a distance, no file and no streams. intervals.icu marks it with
 * `source: "MANUAL"` and a null `file_type`; a ride with a file carries its file's type
 * ("fit", "tcx", ...). Its bulk FIT download (`download-fit-files`) leaves such a ride out of
 * the ZIP. Ids and dates are placeholders.
 */
export function typedInActivity(id: string, date: string): Record<string, unknown> {
  return {
    id,
    name: "Synthetic commute (typed in)",
    type: "Ride",
    start_date: `${date}T06:30:00Z`,
    start_date_local: `${date}T07:30:00`,
    moving_time: 1_800,
    elapsed_time: 1_800,
    distance: 9_000,
    source: "MANUAL",
    file_type: null,
    file_sport_index: null,
    stream_types: [],
    device_name: null,
    has_heartrate: false,
    commute: true,
  };
}
