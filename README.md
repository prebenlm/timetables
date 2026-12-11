# Train timetable comparisons

Compare scheduled arrivals, departures, and stop times on Vestfoldbanen, Bergensbanen, and both branches of Østfoldbanen. Use **Baseline timetable** and **Compare with** to pick either side of the December 2024, 2025, or 2026 change independently. Choose a weekday, Saturday, or Sunday to compare the corresponding service dates. Vestfoldbanen also offers the August 2025 Drammen reopening.

Select a train on the diagram or in the timetable explorer to see each scheduled journey time, from departure at its origin to arrival at its destination. For services that continue beyond the displayed corridor, the journey time includes those additional stops. If the endpoints changed between timetables, the comparison flags the route change alongside the difference in total time.

## Open and publish

Open `index.html` in a browser for local preview. The 2026 data is embedded in the page, and the browser loads each historical archive when selected. The timetable comparisons need no build step, backend, or Entur credentials. Use `?year=2024#ostfoldbanen-ostre` for a before-and-after comparison around a single change, or `?from=2024-after&to=2026-after#ostfoldbanen-ostre` for an independent pair.

[Open the live site](https://prebenlm.github.io/timetables/). GitHub Pages publishes the root of the `main` branch. Push a tested update to `main` to deploy it.

The 2026 Østfoldbanen weekday view uses 30 October 2026 and 8 January 2027. The October baseline predates Vy’s temporary November reductions, and January is a published timetable. Saturday compares 12 and 19 December. On Sunday, Vestre linje compares 1 November and 13 December, and Østre linje compares 6 and 13 December.

Bergensbanen’s 2026 baseline uses 11–13 September, before Vy’s autumn night-train replacements. The after dates are 18 December (Friday), 19 December (Saturday), and 13 December (Sunday).

| Timetable change date | Friday pair | Saturday pair | Sunday pair |
| --- | --- | --- | --- |
| 15 December 2024 | 13 and 20 December | 14 and 21 December | 8 and 15 December. Østfoldbanen uses 24 November and 15 December. |
| 14 December 2025 | 12 and 19 December | 13 and 20 December | 7 and 14 December |

For [Drammen station and the new double track opening to traffic on 31 August 2025](https://orv-banenor-no.banenor.no/prosjekter/alle-prosjekter/nytt-dobbeltspor-drammen-kobbervikdalen/2025/togtrafikken-er-i-gang-pa-nye-drammen-stasjon/), the Vestfoldbanen before dates are 20–22 June. The after dates are 5 September (Friday), 20 September (Saturday), and 31 August (Sunday). The June baseline predates the summer works and the extended August bus substitutions.

The historical comparisons use Entur GTFS snapshots archived by Mobility Database and link to the exact ZIP files in the page. The import uses GTFS service calendars and exceptions, maps platform calls to their stations, and pairs trains by public line and train number even when Entur changes its internal IDs. The selected snapshots list no scheduled replacement buses on the compared lines.

## Replay yesterday’s trains

[Yesterday’s trains](replay.html) loads the previous day in Europe/Oslo directly from Entur for RE11, RX11, F4, L4 and R40. To preview locally, run `python3 -m http.server 8000` and open `http://localhost:8000/replay.html`. The page uses browser modules and needs an HTTP origin and access to Entur.

The replay compares the aimed timetable and reported stop times in [Entur’s Realtime Archive](https://realtime-archive.entur.org/). It uses actual arrival and departure fields and explicit whole-journey or stop cancellations. The archive can omit trains removed from the timetable ahead of time, so the replay covers the journeys Entur archived. Replacement buses appear in the stop-time selector. A recorded train moves between stops only when both ends of that leg have reported times.

Select a train to see its route and delay below the diagram as the replay advances. An estimate compares the recorded and scheduled times at the same fraction of a leg. The panel shows the previous departure and next arrival used in that estimate.

The archive endpoint is the one used by Entur’s explorer. The page retrieves one line at a time, batches journey queries, and keeps results in memory for the visit. No scheduled job or credentials are required.

## Add a railway or comparison

1. Choose the railway, service lines, endpoints, and dates for weekday, Saturday, and Sunday. Check for engineering work or replacement buses that affect whether those dates are comparable.
2. Use [Entur's open NeTEx and GTFS timetables](https://developer.entur.no/open-data/timetable). Save the relevant before and after snapshots outside the public repository, with their source URLs and download dates. The live feeds roll forward, so a past date may need an [archived GTFS feed](https://mobilitydatabase.org/feeds/gtfs/mdb-1078). Record any substitute date or incomplete coverage in the page.
3. Keep shared route metadata in the `railways` configuration in `index.html`. The embedded 2026 data and the historical archives share the same data format. Each train call contains the station code, scheduled arrival, and scheduled departure. For a journey displayed in part, `endpoints` stores the omitted origin as `[station name, departure]` and the omitted destination as `[station name, arrival]`, with `null` for an endpoint already in the displayed calls. Times are seconds since local midnight, can exceed 86,400 for overnight calls, and use `null` for an unavailable event. Register an additional change in `timetableChanges`, or give an additional route a navigation link.
4. Check both directions, the three day types, the train totals, and a sample of arrival, departure, and stop-time differences against the source data before publishing.

Entur’s open feeds require no private API key. Optional requests to [Entur's Journey Planner v3](https://developer.entur.no/docs/open-services/journey-planner#authentication) use the public `ET-Client-Name: prebenlm-timetables` application identifier. Keep raw downloads, personal TRMNL settings, and any credentials outside the published files.

The display uses public data from Entur under [NLOD 2.0](https://data.norge.no/nlod/en/2.0). The page documents the dates, source, and adaptations for each comparison.
