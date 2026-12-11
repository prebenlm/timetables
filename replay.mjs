import {loadReplay, osloClock, serviceDayStart, yesterday} from "./replay-data.mjs";

const $ = id => document.getElementById(id);
const date = yesterday();
const clock = seconds => osloClock(seconds, date);
const nextDay = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);
const dayLength = (serviceDayStart(nextDay) - serviceDayStart(date)) / 1000;
const coast = "Skien|Porsgrunn|Larvik|Sandefjord|Torp|Stokke|Tønsberg|Skoppum|Horten|Holmestrand|Sande|Drammen|Asker|Sandvika|Lysaker|Skøyen|Nationaltheatret|Oslo S|Lillestrøm|Oslo lufthavn|Eidsvoll verk|Eidsvoll|Tangen|Stange|Hamar|Brumunddal|Moelv|Lillehammer";
const west = {
  F4: "Bergen|Arna|Dale|Voss|Myrdal|Hallingskeid|Finse|Haugastøl|Ustaoset|Geilo|Ål|Gol|Nesbyen|Flå|Hønefoss|Vikersund|Hokksund|Drammen|Asker|Sandvika|Lysaker|Nationaltheatret|Oslo S",
  L4: "Bergen|Arna",
  R40: "Bergen|Arna|Trengereid|Vaksdal|Stanghelle|Dale|Bolstadøyri|Evanger|Bulken|Voss|Gjerdåker|Ygre|Kløve|Urdland|Øyeflaten|Skiple|Reimegrend|Mjølfjell|Ljosanbotn|Ørneberget|Vieren|Upsete|Myrdal"
};
const arrivalEvent = {label: "arrival", planned: "plannedArrival", actual: "actualArrival"};
const departureEvent = {label: "departure", planned: "plannedDeparture", actual: "actualDeparture"};
const eventTypes = [arrivalEvent, departureEvent];
const stopName = name => name.replace(/ stasjon$/i, "");
const departure = train => train.firstDeparture ?? train.stops[0]?.plannedDeparture ?? train.stops[0]?.plannedArrival ?? null;
const byTime = (a, b) => a.time - b.time;
const cache = new Map();
let request, frame, previousFrame, replay, time, lastJump, selected, recordedEvents, displayedSecond, previousDisruption, displayedEstimateLeg;

$("service-date").textContent = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", dateStyle: "full"
}).format(new Date(date));

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function delayText(seconds) {
  const minutes = Math.floor(Math.abs(seconds) / 60);
  const remainder = Math.abs(seconds) % 60;
  const duration = [minutes && minutes + "m", remainder && remainder + "s"].filter(Boolean).join(" ");
  return (seconds > 0 ? "+" : "−") + duration;
}

function trainName(train) {
  return (train.bus ? "Bus " : "") + train.number;
}

function routeName(train) {
  const first = train.stops[0];
  const last = train.stops.at(-1);
  if (!first) return "";
  if (first.station === last.station) return stopName(first.name);
  return stopName(first.name) + "–" + stopName(last.name);
}

function makePositions(trains, line) {
  const available = new Set(trains.filter(train => !train.bus).flatMap(train => train.stops.map(stop => stopName(stop.name))));
  const route = (west[line] ?? coast).split("|").filter(name => available.has(name));
  const positions = new Map(route.map((name, index) => [name, route.length > 1 ? index / (route.length - 1) : .5]));
  const stride = Math.max(1, Math.ceil((route.length - 1) / 6));
  const labels = route.filter((_, index) => index === 0 || index === route.length - 1 ||
    (index % stride === 0 && index <= route.length - 1 - stride / 2));
  $("stations").replaceChildren(...labels.map(name => {
    const station = element("li");
    station.style.setProperty("--position", (positions.get(name) * 100) + "%");
    station.append(element("span", name));
    return station;
  }));
  $("diagram").style.setProperty("--mobile-height", Math.max(135, (labels.length - 1) * 56) + "px");
  return positions;
}

function timeline(train, actual) {
  const arrival = actual ? "actualArrival" : "plannedArrival";
  const departure = actual ? "actualDeparture" : "plannedDeparture";
  const segments = [];
  for (const [index, stop] of train.stops.entries()) {
    const at = stop[arrival] ?? stop[departure];
    const until = stop[departure] ?? stop[arrival];
    const next = train.stops[index + 1];
    if (at != null && until != null && at <= until) {
      const hold = at === until ? 30 : 0;
      segments.push({
        from: at, to: until + hold, stop, event: stop[arrival] != null ? arrivalEvent : departureEvent
      });
    }
    if (stop[departure] != null && next?.[arrival] != null && stop[departure] < next[arrival]) {
      segments.push({from: stop[departure], to: next[arrival], stop, next});
    }
  }
  return segments;
}

function activeSegment(segments, at) {
  const activeNow = segment => segment.from <= at && at <= segment.to;
  return segments.find(segment => !segment.next && segment.stop.cancelled && activeNow(segment)) ??
    segments.findLast(activeNow);
}

function fractionThrough(segment, at) {
  return segment.to > segment.from ? (at - segment.from) / (segment.to - segment.from) : 0;
}

function offsetAt(stop, {planned, actual}) {
  return stop[planned] == null || stop[actual] == null ? null : stop[actual] - stop[planned];
}

function delayAt(segment, at) {
  const {stop, next, event, from, to} = segment;
  if (!next) return offsetAt(stop, event);
  const start = offsetAt(stop, departureEvent);
  const end = offsetAt(next, arrivalEvent);
  if (at === from) return start;
  if (at === to) return end;
  if (start == null || end == null || next.plannedArrival < stop.plannedDeparture) return null;
  // Compare the timetable and recorded times at the same fraction of the leg.
  return Math.round(start + (end - start) * fractionThrough(segment, at));
}

function movement(train, positions, mode, track) {
  const positionOf = stop => positions.get(stopName(stop.name));
  const segments = track.map(segment => ({
    ...segment, start: positionOf(segment.stop), end: positionOf(segment.next ?? segment.stop)
  })).filter(segment => segment.start != null && segment.end != null);
  if (!segments.length) return null;
  const start = positionOf(train.stops.find(stop => positionOf(stop) != null));
  const end = positionOf(train.stops.findLast(stop => positionOf(stop) != null));
  const direction = end < start ? -1 : 1;
  const label = (mode === "observed" ? "Recorded" : "Timetable") + " · Train " + train.number;
  const button = element("button", (direction < 0 ? "← " : "→ ") + train.number, "marker " + mode);
  button.type = "button";
  button.hidden = true;
  button.style.setProperty("--lane", direction * 13 + "px");
  button.setAttribute("aria-controls", "selected-train stop-times");
  button.addEventListener("click", () => selectTrain(train));
  return {train, button, label, direction, segments};
}

function disruptions(train) {
  if (train.cancelled) {
    const time = departure(train);
    return time == null ? [] : [{time, train, text: "Train " + train.number + " cancelled"}];
  }
  return train.stops.flatMap((stop, index) => {
    const station = stopName(stop.name);
    if (stop.cancelled) {
      const time = stop.plannedArrival ?? stop.plannedDeparture;
      return time == null ? [] : [{time, train, index, text: trainName(train) + " · " + station + " stop cancelled"}];
    }
    return eventTypes.flatMap(({label, planned, actual}) => {
      const time = stop[actual];
      if (time == null || stop[planned] == null || time <= stop[planned]) return [];
      return [{time, train, index, text: trainName(train) + " · " + station + " " + label + " " + delayText(time - stop[planned])}];
    });
  });
}

function setPlaying(playing) {
  if (frame != null) cancelAnimationFrame(frame);
  previousFrame = null;
  frame = playing ? requestAnimationFrame(advance) : null;
  $("play").textContent = playing ? "Ⅱ Pause" : "▶ Play";
}

function advance(now) {
  if (previousFrame != null) {
    time = Math.min(replay.end, time + (now - previousFrame) / 1000 * Number($("speed").value));
    render();
  }
  if (time >= replay.end) {
    setPlaying(false);
    return;
  }
  previousFrame = now;
  frame = requestAnimationFrame(advance);
}

function render() {
  const second = Math.floor(time);
  if (displayedSecond !== second) {
    displayedSecond = second;
    const label = clock(second);
    $("clock").textContent = label;
    $("time").value = second;
    $("time").setAttribute("aria-valuetext", label);
    const latest = lastJump ?? replay.events.findLastIndex(event => event.time <= time);
    if (latest !== previousDisruption) {
      previousDisruption = latest;
      const event = replay.events[latest];
      $("disruption").textContent = event ? clock(event.time) + " · " + event.text :
        replay.events.length ? "No reported disruption yet at this time." : "No delays or cancellations reported for this line.";
    }
    $("next").disabled = latest >= replay.events.length - 1;
    renderTrainProgress(second);
  }
  for (const {train, button, label, direction, segments} of replay.markers) {
    const active = activeSegment(segments, time);
    button.hidden = !active;
    if (!active) continue;
    const position = active.start + (active.end - active.start) * fractionThrough(active, time);
    button.style.setProperty("--position", position * 100 + "%");
    const delay = button.classList.contains("observed") ? delayAt(active, second) : null;
    const delayed = delay > 0;
    const cancelled = train.cancelled || (!active.next && active.stop.cancelled);
    button.classList.toggle("delayed", delayed);
    button.classList.toggle("cancelled", cancelled);
    const description = label + (cancelled ? " · Cancelled" : delayed ? " · " + delayText(delay) : "");
    if (button.title !== description) {
      button.title = description;
      button.setAttribute("aria-label", description);
      button.textContent = (cancelled ? "×" : delayed ? "+" : direction < 0 ? "←" : "→") + " " + train.number;
    }
    button.setAttribute("aria-pressed", String(train === selected));
  }
}

function timingLabel(delay) {
  if (delay == null) return "Delay unknown";
  if (delay === 0) return "On time";
  const duration = delayText(delay).slice(1);
  return duration + (delay > 0 ? " late" : " early");
}

function recordedProgress({stop, event, time}) {
  const planned = stop[event.planned];
  return {
    delay: offsetAt(stop, event),
    source: "Recorded " + event.label + " at " + stopName(stop.name) + " · " + clock(time) +
      (planned == null ? "" : " (scheduled " + clock(planned) + ")")
  };
}

function trainProgress(at) {
  const {planned, observed} = replay.timelines.get(selected);
  const scheduled = activeSegment(planned, at);
  const current = activeSegment(observed, at);
  const last = recordedEvents.findLast(event => event.time <= at);
  if (selected.cancelled) return {cancelled: true, source: "Whole journey cancelled in Entur’s archive"};
  if (scheduled && !scheduled.next && scheduled.stop.cancelled) {
    return {cancelled: true, source: stopName(scheduled.stop.name) + " stop cancelled in Entur’s archive"};
  }
  if (last?.time === at) return recordedProgress(last);
  if (current?.next) {
    const delay = delayAt(current, at);
    if (delay != null) return {delay, source: "Estimated between stops", estimateLeg: current};
  }
  if (current?.event) {
    return recordedProgress({stop: current.stop, event: current.event, time: current.from});
  }
  if (last && last.stop === selected.stops.at(-1)) return recordedProgress(last);
  if (last) {
    const {delay, source} = recordedProgress(last);
    const suffix = delay == null ? "" : " · " + timingLabel(delay);
    return {source: "Last report · " + source + suffix};
  }
  const start = departure(selected);
  const station = selected.stops[0];
  if (start != null && at < start) {
    return {label: "Scheduled", source: "Departure " + clock(start) + (station ? " from " + stopName(station.name) : "")};
  }
  if (station?.plannedDeparture != null && station.actualDeparture != null &&
      station.plannedDeparture < at && at < station.actualDeparture) {
    const delay = at - station.plannedDeparture;
    return {
      delay, label: "At least " + timingLabel(delay),
      source: "Awaiting departure from " + stopName(station.name) + " · Scheduled " + clock(station.plannedDeparture)
    };
  }
  return {source: "No recorded stop time at this point in the replay"};
}

function renderTrainProgress(at) {
  const {delay, cancelled, label, source, estimateLeg} = trainProgress(at);
  const status = $("selected-train-delay");
  const text = cancelled ? "Cancelled" : label ?? timingLabel(delay);
  if (status.textContent !== text) status.textContent = text;
  status.dataset.status = cancelled ? "cancelled" : delay > 0 ? "delayed" : "";
  const note = $("selected-train-source");
  if (note.textContent !== source) note.textContent = source;
  renderEstimateInputs(estimateLeg);
}

function renderEstimateInputs(leg) {
  if (leg === displayedEstimateLeg) return;
  displayedEstimateLeg = leg;
  const inputs = $("estimate-inputs");
  inputs.hidden = !leg;
  if (!leg) return;
  const events = [["Previous", leg.stop, departureEvent], ["Next", leg.next, arrivalEvent]];
  inputs.replaceChildren(...events.map(([position, stop, event]) => {
    const item = element("div");
    const offset = offsetAt(stop, event);
    const times = element("dd");
    times.append(
      element("span", "Scheduled " + clock(stop[event.planned])),
      element("span", "Recorded " + clock(stop[event.actual])),
      element("strong", timingLabel(offset), offset > 0 ? "delayed" : "")
    );
    item.append(element("dt", position + " " + event.label + " · " + stopName(stop.name)), times);
    return item;
  }));
}

function renderStops(train, activeIndex) {
  const rows = train.stops.map((stop, index) => {
    const row = element("tr");
    const station = element("th", stopName(stop.name));
    station.scope = "row";
    row.append(station, element("td", clock(stop.plannedArrival)), element("td", clock(stop.plannedDeparture)));
    let hasActual = false;
    let missing = false;
    for (const {planned, actual} of eventTypes) {
      const cell = element("td", clock(stop[actual]));
      if (stop[planned] != null && stop[actual] == null) missing = true;
      if (stop[actual] != null) hasActual = true;
      if (stop[actual] != null && stop[planned] != null) {
        const difference = stop[actual] - stop[planned];
        if (difference) cell.append(element("small", delayText(difference)));
        if (difference > 0) cell.classList.add("late");
      }
      row.append(cell);
    }
    const status = stop.cancelled ? "Cancelled" : missing ? hasActual ? "Partly recorded" : "No recorded time" : "";
    if (status) station.append(element("span", status, "mobile-status"));
    row.append(element("td", status, "stop-status"));
    row.classList.toggle("cancelled-row", stop.cancelled);
    row.classList.toggle("active-stop", index === activeIndex);
    return row;
  });
  $("stop-times").replaceChildren(...rows);
  $("train-status").textContent = train.cancelled ? "Whole journey cancelled." : train.bus ?
    "Replacement bus in the archive. Review its stop times below." : !rows.length ? "The archive returned no stop times." : "";
}

function selectTrain(train, activeIndex) {
  selected = train;
  recordedEvents = train.stops.flatMap(stop => eventTypes
    .filter(event => stop[event.actual] != null)
    .map(event => ({stop, event, time: stop[event.actual]}))).sort(byTime);
  $("selected-train-title").textContent = replay.line + " · " + (train.bus ? "Bus " : "Train ") + train.number;
  $("selected-train-route").textContent = routeName(train);
  $("train").value = train.id;
  renderStops(train, activeIndex);
  displayedSecond = null;
  render();
}

function showReplay(data, line) {
  const trains = [...data.trains].sort((a, b) => (departure(a) ?? Infinity) - (departure(b) ?? Infinity));
  const positions = makePositions(trains, line);
  const timelines = new Map(trains.map(train => [train, {planned: timeline(train, false), observed: timeline(train, true)}]));
  const markers = trains.filter(train => !train.bus)
    .flatMap(train => Object.entries(timelines.get(train)).map(([mode, track]) => movement(train, positions, mode, track)))
    .filter(Boolean);
  const events = trains.flatMap(disruptions).sort(byTime);
  const allTimes = trains.flatMap(train => [departure(train), ...train.stops.flatMap(stop =>
    [stop.plannedArrival, stop.plannedDeparture, stop.actualArrival, stop.actualDeparture])]).filter(value => value != null);
  const buses = trains.filter(train => train.bus).length;
  const full = trains.filter(train => train.cancelled).length;
  const partial = trains.filter(train => !train.cancelled && train.stops.some(stop => stop.cancelled)).length;
  const coverage = [
    (trains.length - buses) + " train records",
    buses ? buses + " replacement bus " + (buses === 1 ? "record" : "records") : "",
    full + " whole-journey and " + partial + " partial cancellations reported",
    data.withoutRecords ? data.withoutRecords + " journeys with no usable update" : ""
  ].filter(Boolean);
  replay = {line, trains, timelines, markers, events, start: Math.min(0, ...allTimes), end: Math.max(dayLength, ...allTimes)};
  $("markers").replaceChildren(...markers.map(marker => marker.button));
  $("coverage").textContent = coverage.join(" · ");
  $("train").replaceChildren(...trains.map(train => {
    const status = train.cancelled ? "Cancelled" : train.extra && !train.bus ? "Added journey" : "";
    const option = element("option", [clock(departure(train)), trainName(train), routeName(train), status].filter(Boolean).join(" · "));
    option.value = train.id;
    return option;
  }));

  const slider = $("time");
  slider.min = replay.start;
  slider.max = replay.end;
  slider.step = 1;
  time = Math.min(...allTimes, replay.end);
  lastJump = null;
  displayedSecond = previousDisruption = null;
  $("details").hidden = $("player").hidden = false;
  $("loading").hidden = true;
  const first = trains[0];
  if (first) selectTrain(first);
}

async function showLine() {
  setPlaying(false);
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const line = $("line").value;
  $("player").hidden = $("details").hidden = $("retry").hidden = true;
  $("loading").hidden = false;
  $("loading").textContent = "Loading " + line + " from the Entur archive…";
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]);
    const data = cache.get(line) ?? await loadReplay(line, date, {signal});
    if (controller.signal.aborted) return;
    cache.set(line, data);
    if (!data.trains.length) {
      $("loading").textContent = "The Entur archive has no usable records for this line on this date.";
      return;
    }
    showReplay(data, line);
  } catch (error) {
    if (controller.signal.aborted) return;
    console.warn(error);
    $("loading").textContent = "Couldn’t load " + line + " from the Entur archive.";
    $("retry").hidden = false;
  }
}

$("line").addEventListener("change", showLine);
$("retry").addEventListener("click", showLine);
$("play").addEventListener("click", () => {
  if (time >= replay.end) {
    time = replay.start;
    lastJump = null;
    render();
  }
  if (frame == null) lastJump = null;
  setPlaying(frame == null);
});
$("time").addEventListener("input", event => {
  time = Number(event.target.value);
  lastJump = null;
  render();
});
$("next").addEventListener("click", () => {
  const index = lastJump == null ? replay.events.findIndex(event => event.time > time) : lastJump + 1;
  const event = replay.events[index];
  if (!event) return;
  setPlaying(false);
  time = event.time;
  lastJump = index;
  displayedSecond = null;
  selectTrain(event.train, event.index);
});
$("train").addEventListener("change", event => {
  const train = replay.trains.find(candidate => candidate.id === event.target.value);
  if (!train) return;
  setPlaying(false);
  const start = departure(train);
  if (start != null) time = start;
  lastJump = null;
  selectTrain(train);
});

if (location.search) {
  const line = new URLSearchParams(location.search).get("line");
  if ([...$("line").options].some(option => option.value === line)) $("line").value = line;
}
showLine();
