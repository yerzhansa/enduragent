---- MODULE CoachText ----
\* The coach's written text for one Activity (its review) or for one missed workout (its note).
\* It costs one reply on the athlete's model each time it is written.
\* Fixed = FALSE: the approved design. Fixed = TRUE: with the decisions.
\* Waits = TRUE: the first text for a ride with a file waits for the file's data (streams).
\* LapsLine = TRUE: a kept text written before the ride's laps lined up says so.
\* FileLine = TRUE: a kept text written from the summary says so once the ride's file data arrives.
EXTENDS Naturals
CONSTANTS Fixed, Waits, LapsLine, FileLine
VARIABLES match, open, text, startedFor, writtenFor, replies, asks, model, marker, failedBy, spentAfterModelFailure,
          file, streams, laps, gaveUp, startedFrom, writtenFrom, lapsMarker, fileMarker
vars == <<match, open, text, startedFor, writtenFor, replies, asks, model, marker, failedBy, spentAfterModelFailure,
          file, streams, laps, gaveUp, startedFrom, writtenFrom, lapsMarker, fileMarker>>
ride == <<file, streams, laps, gaveUp>>
lines == <<lapsMarker, fileMarker>>
\* marker: the page shows "Written before you changed the match". Only the fixed app sets it.
\* failedBy: why a failed text failed. "model": the model answered with an error or not at all.
\* "quit": the app quit while the coach wrote. Only the fixed app tells them apart on open.
\* spentAfterModelFailure: an open after a model failure spent a reply.
\* file: the ride was recorded on a device and has a file. FALSE: typed in by hand, a summary only.
\* streams: the file's data has reached the app ("none", "in"). laps: the steps line up by lap.
\* startedFrom, writtenFrom: what the text read: "summary", "file" (its data, not by lap) or "laps".
\* lapsMarker: the page shows "Written before this ride's laps arrived". Only LapsLine sets it.
\* gaveUp: 3 days passed since the ride started and a direct check after that found no file data,
\* so the review is written from the summary. fileMarker: the page shows "Written before this ride's
\* file arrived". Only FileLine sets it.

\* match: "pending" (it may be a Plan Workout, the athlete has not said), "workout", "none".
\* text: "none", "writing", "kept", "failed". replies: replies spent. asks: times the athlete
\* opened it or pressed Write again or Try again (each may spend one reply).

Init == /\ match \in {"pending", "none"} /\ open = FALSE /\ text = "none"
        /\ startedFor = "-" /\ writtenFor = "-" /\ replies = 0 /\ asks = 0 /\ model \in {"up", "down"} /\ marker = FALSE
        /\ failedBy = "-" /\ spentAfterModelFailure = FALSE
        /\ file \in BOOLEAN /\ streams = "none" /\ laps = "none" /\ gaveUp = FALSE
        /\ startedFrom = "-" /\ writtenFrom = "-" /\ lapsMarker = FALSE /\ fileMarker = FALSE

From == IF ~file \/ streams = "none" THEN "summary" ELSE IF laps = "in" THEN "laps" ELSE "file"
DataReady == ~Waits \/ ~file \/ streams = "in" \/ gaveUp

StartWriting == text' = "writing" /\ startedFor' = match /\ startedFrom' = From
                /\ replies' = replies + 1 /\ failedBy' = "-"

OpenWrites == text = "none" \/ (text = "failed" /\ (failedBy = "quit" \/ ~Fixed))

YouOpen ==
  /\ ~open /\ open' = TRUE /\ asks' = asks + 1
  /\ IF match # "pending" /\ OpenWrites /\ DataReady
       THEN /\ StartWriting
            /\ spentAfterModelFailure' = (spentAfterModelFailure \/ (text = "failed" /\ failedBy = "model"))
            /\ UNCHANGED <<match, writtenFor, model, marker, ride, writtenFrom, lines>>
       ELSE UNCHANGED <<match, text, startedFor, writtenFor, replies, model, marker, failedBy, spentAfterModelFailure,
                        ride, startedFrom, writtenFrom, lines>>
YouLeave == open /\ open' = FALSE
  /\ UNCHANGED <<match, text, startedFor, writtenFor, replies, asks, model, marker, failedBy, spentAfterModelFailure,
                 ride, startedFrom, writtenFrom, lines>>
YouDecideTheMatch ==
  /\ match = "pending" /\ \E m \in {"workout", "none"} : match' = m
  /\ IF open /\ text = "none" /\ DataReady
       THEN text' = "writing" /\ startedFor' = match' /\ startedFrom' = From
            /\ replies' = replies + 1 /\ failedBy' = "-"
       ELSE UNCHANGED <<text, startedFor, replies, failedBy, startedFrom>>
  /\ UNCHANGED <<open, writtenFor, asks, model, marker, spentAfterModelFailure, ride, writtenFrom, lines>>
YouChangeTheMatchLater ==   \* from the calendar: "Is this it?" on another day, or undoing a Confirm
  /\ match \in {"workout", "none"} /\ match' = IF match = "workout" THEN "none" ELSE "workout"
  /\ marker' = IF Fixed THEN (text = "kept" /\ writtenFor # match') ELSE marker
  /\ UNCHANGED <<open, text, startedFor, writtenFor, replies, asks, model, failedBy, spentAfterModelFailure,
                 ride, startedFrom, writtenFrom, lines>>
\* The open page reads the ride again after every sync and every check, so a first text it waited
\* for starts once the data arrives, or once the wait is given up.
OpenPageWrites(from) ==
  IF Waits /\ open /\ match # "pending" /\ text = "none"
    THEN text' = "writing" /\ startedFor' = match /\ replies' = replies + 1 /\ failedBy' = "-"
         /\ startedFrom' = from
    ELSE UNCHANGED <<text, startedFor, replies, failedBy, startedFrom>>
\* A summary text kept before the file's data arrived says so once it does.
FileLineOnArrival == fileMarker' = IF FileLine THEN (fileMarker \/ (text = "kept" /\ writtenFrom = "summary"))
                                   ELSE fileMarker
TheFileArrives ==
  /\ file /\ streams = "none" /\ streams' = "in"
  /\ OpenPageWrites(IF laps = "in" THEN "laps" ELSE "file")
  /\ FileLineOnArrival
  /\ UNCHANGED <<match, open, writtenFor, asks, model, marker, spentAfterModelFailure, laps, file, gaveUp,
                 writtenFrom, lapsMarker>>
\* 3 days after the ride started, a direct check of intervals.icu still finds no file data.
TheWaitIsGivenUp ==
  /\ file /\ streams = "none" /\ ~gaveUp /\ gaveUp' = TRUE
  /\ OpenPageWrites("summary")
  /\ UNCHANGED <<match, open, writtenFor, asks, model, marker, spentAfterModelFailure, file, streams, laps,
                 writtenFrom, lines>>
\* A ride typed in by hand is joined by a record from a device, with its file's data.
TheFileAppears ==
  /\ ~file /\ file' = TRUE /\ streams' = "in"
  /\ FileLineOnArrival
  /\ UNCHANGED <<match, open, text, startedFor, writtenFor, replies, asks, model, marker, failedBy,
                 spentAfterModelFailure, laps, gaveUp, startedFrom, writtenFrom, lapsMarker>>
\* The app lines up laps only for a ride confirmed as a Plan Workout.
TheLapsArrive ==
  /\ file /\ match = "workout" /\ laps = "none" /\ laps' = "in"
  /\ lapsMarker' = IF LapsLine THEN (lapsMarker \/ (text = "kept" /\ writtenFrom = "file" /\ streams = "in"))
                   ELSE lapsMarker
  /\ UNCHANGED <<match, open, text, startedFor, writtenFor, replies, asks, model, marker, failedBy,
                 spentAfterModelFailure, file, streams, gaveUp, startedFrom, writtenFrom, fileMarker>>
WritingFinishes ==
  /\ text = "writing" /\ model = "up"
  /\ text' = "kept" /\ writtenFor' = startedFor /\ writtenFrom' = startedFrom
  /\ marker' = IF Fixed THEN startedFor # match ELSE marker
  /\ lapsMarker' = (LapsLine /\ startedFrom = "file" /\ laps = "in")
  /\ fileMarker' = (FileLine /\ startedFrom = "summary" /\ file /\ streams = "in")
  /\ UNCHANGED <<match, open, startedFor, replies, asks, model, failedBy, spentAfterModelFailure, ride, startedFrom>>
WritingFails ==
  /\ text = "writing" /\ model = "down" /\ text' = "failed" /\ failedBy' = "model"
  /\ UNCHANGED <<match, open, startedFor, writtenFor, replies, asks, model, marker, spentAfterModelFailure,
                 ride, startedFrom, writtenFrom, lines>>
AppQuitsWhileWriting ==
  /\ text = "writing" /\ text' = "failed" /\ failedBy' = "quit" /\ open' = FALSE
  /\ UNCHANGED <<match, startedFor, writtenFor, replies, asks, model, marker, spentAfterModelFailure,
                 ride, startedFrom, writtenFrom, lines>>
YouPressWriteAgain ==
  /\ open /\ text \in {"kept", "failed"} /\ match # "pending" /\ DataReady /\ asks' = asks + 1
  /\ StartWriting
  /\ UNCHANGED <<match, open, writtenFor, model, marker, spentAfterModelFailure, ride, writtenFrom, lines>>
ModelChanges == model' = (IF model = "up" THEN "down" ELSE "up")
  /\ UNCHANGED <<match, open, text, startedFor, writtenFor, replies, asks, marker, failedBy, spentAfterModelFailure,
                 ride, startedFrom, writtenFrom, lines>>

Next == YouOpen \/ YouLeave \/ YouDecideTheMatch \/ YouChangeTheMatchLater \/ WritingFinishes
        \/ WritingFails \/ AppQuitsWhileWriting \/ YouPressWriteAgain \/ ModelChanges
        \/ TheFileArrives \/ TheWaitIsGivenUp \/ TheFileAppears \/ TheLapsArrive

Small == replies <= 2 /\ asks <= 2

\* Rules.
NoReplyWithoutAsking == replies <= asks
NoTextBeforeTheMatch == text \in {"writing", "kept"} => startedFor # "pending"
\* A kept text describes the current match, or says plainly which match it was written for.
\* A ride with a file keeps a text written from its summary only once the wait for its file data was
\* given up, and says so once that data arrives.
\* A kept text written before the steps lined up by lap says so once they do.
KeptTextIsHonest ==
  /\ (text = "kept" /\ writtenFor # match) => marker
  /\ (text = "kept" /\ file /\ writtenFrom = "summary") => IF streams = "in" THEN fileMarker ELSE gaveUp
  /\ (text = "kept" /\ writtenFrom = "file" /\ laps = "in") => lapsMarker
\* Opening a text the model failed to write shows the failure and Write again, and spends nothing.
OpenAfterModelFailureSpendsNothing == ~spentAfterModelFailure
====
