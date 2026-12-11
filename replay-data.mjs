const endpoint = "https://api.entur.io/realtime/invalid-et/graphql";
const codespace = "VYG";
const zone = "Europe/Oslo";
const localDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit"
});
const localTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: zone, timeStyle: "medium", hourCycle: "h23"
});

export function yesterday(now = new Date()) {
  const today = new Date(localDate.format(now) + "T00:00:00Z");
  today.setUTCDate(today.getUTCDate() - 1);
  return today.toISOString().slice(0, 10);
}

export function serviceDayStart(date) {
  const utc = Date.parse(date + "T00:00:00Z");
  // Oslo is one or two hours ahead of UTC, and its clock changes occur after midnight.
  const hoursAhead = Number(localTime.format(new Date(utc)).slice(0, 2));
  return utc - hoursAhead * 3600000;
}

export function osloClock(seconds, date) {
  if (seconds == null) return "—";
  const time = new Date(serviceDayStart(date) + Math.round(seconds) * 1000);
  const dayOffset = Math.round((Date.parse(localDate.format(time)) - Date.parse(date)) / 86400000);
  const suffix = dayOffset > 0 ? " +" + dayOffset : dayOffset < 0 ? " " + dayOffset : "";
  return localTime.format(time).replace(/:00$/, "") + suffix;
}

function serviceTime(timestamp, start) {
  const time = Date.parse(timestamp);
  return Number.isFinite(time) ? Math.floor((time - start) / 1000) : null;
}

const listQuery = `query ReplayJourneys($line: String!, $date: Date!) {
  journeys: estimatedVehicleJourneyKeysForCodespaceAndLine(codespaceID: "VYG", lineID: $line, serviceDate: $date) {
    datedServiceJourneyID { datedServiceJourneyID serviceJourneyID serviceDate }
    firstAimedDeparture numberOfCancellationUpdates
  }
}`;

const updateFields = `
  recordedAtTime isValid isCancelled isExtraJourney
  recordedCalls {
    order stopPointRef stopPointName aimedArrivalTime aimedDepartureTime actualArrivalTime actualDepartureTime
    cancelled duplicate invalidArrival invalidDeparture
  }
  estimatedCalls { order stopPointRef stopPointName aimedArrivalTime aimedDepartureTime cancelled duplicate }
`;

async function archive(query, variables, signal, fetchData) {
  const response = await fetchData(endpoint, {
    method: "POST",
    headers: {"Content-Type": "application/json", "ET-Client-Name": "prebenlm-timetables"},
    body: JSON.stringify({query, variables}),
    signal
  });
  if (!response.ok) throw new Error("Entur archive returned HTTP " + response.status);
  const result = await response.json();
  if (result.errors?.length || !result.data) throw new Error("Entur archive could not answer the query");
  return result.data;
}

function keyFor(journey) {
  const {datedServiceJourneyID: dated, serviceJourneyID: service, serviceDate} = journey.datedServiceJourneyID ?? {};
  if (dated) return {id: dated, args: {datedServiceJourneyID: dated}};
  if (service && serviceDate) return {id: service, args: {serviceJourneyID: service, serviceDate}};
  return null;
}

function normalizeJourney(key, record, date) {
  const start = serviceDayStart(date);
  const rawCalls = [...(record.estimatedCalls ?? []), ...(record.recordedCalls ?? [])];
  const calls = new Map();
  for (const raw of rawCalls) {
    if (!raw?.stopPointRef || !Number.isInteger(raw.order) || raw.duplicate) continue;
    const previous = calls.get(raw.order);
    const sameStop = previous?.station === raw.stopPointRef ? previous : null;
    const call = {
      station: raw.stopPointRef,
      name: raw.stopPointName || raw.stopPointRef,
      order: raw.order,
      plannedArrival: serviceTime(raw.aimedArrivalTime, start) ?? sameStop?.plannedArrival ?? null,
      plannedDeparture: serviceTime(raw.aimedDepartureTime, start) ?? sameStop?.plannedDeparture ?? null,
      actualArrival: raw.invalidArrival ? null : serviceTime(raw.actualArrivalTime, start),
      actualDeparture: raw.invalidDeparture ? null : serviceTime(raw.actualDepartureTime, start),
      cancelled: record.isCancelled === true || raw.cancelled === true || sameStop?.cancelled === true
    };
    if (call.cancelled) {
      call.actualArrival = null;
      call.actualDeparture = null;
    } else {
      // A train can sit at its origin before the booked service begins.
      if (call.plannedArrival == null) call.actualArrival = null;
      if (call.plannedDeparture == null) call.actualDeparture = null;
    }
    calls.set(raw.order, call);
  }

  const stops = [...calls.values()].sort((a, b) => a.order - b.order);
  const code = key.id.split(":").at(-1);
  const supplemental = code.match(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}-(\d+)-\d{4}-/i);
  const number = supplemental?.[1] ?? code.match(/^(?:BUS-)?(\d+)(?:[-_]|$)/)?.[1] ?? code;
  return {
    id: key.id,
    number,
    bus: /^BUS[-_]/i.test(code) || (supplemental && stops.some(stop => /terminal| E16$/i.test(stop.name))) || false,
    extra: record.isExtraJourney === true,
    cancelled: record.isCancelled === true || (stops.length > 0 && stops.every(stop => stop.cancelled)),
    firstDeparture: stops[0]?.plannedDeparture ?? serviceTime(key.firstAimedDeparture, start),
    stops
  };
}

function chooseUpdate(records) {
  // A cancellation update may omit calls. Keep the last known plan for the replay.
  const valid = records.filter(record => record?.isValid || record?.isCancelled ||
    record?.estimatedCalls?.some(call => call?.cancelled));
  valid.sort((a, b) => Date.parse(a.recordedAtTime) - Date.parse(b.recordedAtTime));
  const last = valid.at(-1);
  if (!last?.isCancelled || last.estimatedCalls?.length || last.recordedCalls?.length) return last;
  const withPlan = valid.findLast(record => record.estimatedCalls?.length || record.recordedCalls?.length);
  return {...withPlan, ...last, estimatedCalls: withPlan?.estimatedCalls, recordedCalls: withPlan?.recordedCalls};
}

export async function loadReplay(line, date, {signal, fetchData = fetch} = {}) {
  const lineId = codespace + ":Line:" + line;
  const {journeys} = await archive(listQuery, {line: lineId, date}, signal, fetchData);
  const keyed = new Map();
  let withoutRecords = 0;
  for (const journey of journeys ?? []) {
    if (!journey) continue;
    const key = keyFor(journey);
    if (key) keyed.set(key.id, {
      ...key, firstAimedDeparture: journey.firstAimedDeparture,
      cancellationUpdates: journey.numberOfCancellationUpdates
    });
    else withoutRecords++;
  }
  const keys = [...keyed.values()];
  const trains = [];
  // Bound each response and avoid fan-out proportional to the number of trains.
  for (let offset = 0; offset < keys.length; offset += 30) {
    const batches = [0, 10, 20].map(start => keys.slice(offset + start, offset + start + 10)).filter(batch => batch.length);
    const results = await Promise.all(batches.map(async batch => {
      const variables = {line: lineId};
      const declarations = ["$line: String!"];
      const selections = batch.map((key, index) => {
        const args = Object.entries(key.args).map(([field, value]) => {
          const variable = field + index;
          variables[variable] = value;
          declarations.push("$" + variable + (field === "serviceDate" ? ": Date!" : ": String!"));
          return field + ": $" + variable;
        });
        const method = key.cancellationUpdates > 0 ? "estimatedVehicleJourneys" : "latestValidEstimatedVehicleJourney";
        return `j${index}: ${method}(codespaceID: "VYG", lineID: $line, ${args.join(", ")}) { ${updateFields} }`;
      });
      const data = await archive(`query ReplayRecords(${declarations.join(", ")}) { ${selections.join("\n")} }`, variables, signal, fetchData);
      return batch.map((key, index) => {
        const result = data["j" + index];
        const record = Array.isArray(result) ? chooseUpdate(result) : result;
        return record ? normalizeJourney(key, record, date) : null;
      });
    }));
    for (const train of results.flat()) {
      if (train?.stops.length || train?.cancelled) trains.push(train);
      else withoutRecords++;
    }
  }
  return {trains, withoutRecords};
}
