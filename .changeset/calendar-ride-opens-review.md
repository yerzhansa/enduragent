---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/i18n": patch
---

User-facing: Clicking a ride on the Calendar now opens that ride in Activity review. You can also reach it with Tab and open it with Enter.

Calendar ride tiles (rides with no Plan, and extra rides next to a Plan) were plain `div`s with no handler. They are now buttons when Activity review lists the ride (the last 120 days), styled like the workout cards (`CARD` + `OPENS`). They have a new screen-reader label, `plan.calendar.activity.open`, in all 16 languages. Clicking one calls the new `activityReviewActions.openRide(activityId)`, which switches to Activity review and opens it on that ride (`controller.open(activityId)`), without first selecting and reading another ride.
