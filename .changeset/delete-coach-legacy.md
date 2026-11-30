---
"@enduragent/coach": patch
"@enduragent/coach-client": patch
"@enduragent/coach-contract": patch
"@enduragent/desktop": patch
"@enduragent/engine": patch
"@enduragent/kernel": patch
"@enduragent/kernel-node": patch
"@enduragent/sport-cycling": patch
---

User-facing: Nothing changes for the athlete.

The coach drops the code that only the old Plan and Training pages and the old Chat planning flows used. That covers the legacy planning operations and lifecycle, the cycling draft builder, the planning request intake, the race course and race outcome code, the Training page's activity analysis, and the kernel repositories nothing reads any more. The RPC methods `getPlanState`, `executePlanTransition`, `createPlanningRequest`, `createWorkoutPlanningRequest`, `getPlanningRequest`, `retryPlanningRequest`, `resumePlanningRequests`, `getActivityAnalysis` and `plan.history` are gone, with the `coach.planProgress` notification and the PL-T and PL-S ids. `listPlanningRequests` stays as Chat's Plan creation read. Every table and migration stays.
