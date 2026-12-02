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
