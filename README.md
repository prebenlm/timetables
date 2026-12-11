# Train timetable comparisons

Compare scheduled arrivals, departures, and stop times on Vestfoldbanen, Bergensbanen, and both branches of Østfoldbanen around the 13 December 2026 timetable change. The comparisons are in one HTML file with animated trains and a timetable explorer.

## Open and publish

Open `index.html` in a browser for local preview. The timetable data is embedded in the page, so viewing the schedule and running the animation need no build step, backend, or Entur credentials.

[Open the live site](https://prebenlm.github.io/timetables/). GitHub Pages publishes the root of the `main` branch. Push a tested update to `main` to deploy it.

The Østfoldbanen weekday view uses Friday 30 October 2026 and Friday 8 January 2027. Entur lists no scheduled replacement buses on the included lines in those snapshots. The October baseline predates Vy’s temporary November reductions, and January is a published timetable. Saturday compares 12 and 19 December, and Sunday compares 6 and 13 December.

## Replay yesterday’s trains

[Yesterday’s trains](replay.html) loads the previous day in Europe/Oslo directly from Entur for RE11, RX11, F4, L4 and R40. To preview locally, run `python3 -m http.server 8000` and open `http://localhost:8000/replay.html`. The page uses browser modules and needs an HTTP origin and access to Entur.

The replay compares the aimed timetable and reported stop times in [Entur’s Realtime Archive](https://realtime-archive.entur.org/). It uses actual arrival and departure fields and explicit whole-journey or stop cancellations. The archive can omit trains removed from the timetable ahead of time, so the replay covers the journeys Entur archived. Replacement buses appear in the stop-time selector. A recorded train moves between stops only when both ends of that leg have reported times.

Select a train to see its route and delay below the diagram as the replay advances. An estimate compares the recorded and scheduled times at the same fraction of a leg. The panel shows the previous departure and next arrival used in that estimate.

The archive endpoint is the one used by Entur’s explorer. The page retrieves one line at a time, batches journey queries, and keeps results in memory for the visit. No scheduled job or credentials are required.

## Add a railway or comparison

1. Choose the railway, service lines, endpoints, and dates for weekday, Saturday, and Sunday. Check for engineering work or replacement buses that affect whether those dates are comparable.
2. Use [Entur's open NeTEx and GTFS timetables](https://developer.entur.no/open-data/timetable). Save the relevant before and after snapshots outside the public repository, with their source URLs and download dates. The live feeds roll forward, so a past date may need an [archived GTFS feed](https://mobilitydatabase.org/feeds/gtfs/mdb-1078). Record any substitute date or incomplete coverage in the page.
3. Add the route metadata and its normalized schedule to `index.html`. The JSON script blocks hold the dates, stations, and train calls. Each call contains the station code, scheduled arrival, and scheduled departure. Times are seconds since local midnight, can exceed 86,400 for overnight calls, and use `null` for an unavailable event. Add the route to the `railways` configuration and give it a navigation link.
4. Check both directions, the three day types, the train totals, and a sample of arrival, departure, and stop-time differences against the source data before publishing.

Entur’s open feeds require no private API key. Optional requests to [Entur's Journey Planner v3](https://developer.entur.no/docs/open-services/journey-planner#authentication) use the public `ET-Client-Name: prebenlm-timetables` application identifier. Keep raw downloads, personal TRMNL settings, and any credentials outside the published files.

The display uses public data from Entur under [NLOD 2.0](https://data.norge.no/nlod/en/2.0). The page documents the dates, source, and adaptations for each comparison.
