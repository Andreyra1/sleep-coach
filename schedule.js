const MINUTE = 60 * 1000;

export const PROFILE = Object.freeze({
  wakeWindows: [105, 135, 135, 135],
  napDurations: [75, 75, 45, 30],
  maxFinalWakeWindow: 180,
  normalFinalWakeWindow: 150,
  fourthNapFinalWakeWindow: 105,
  minimumBridgeWindow: 75,
  maxNaps: 4,
});

export const DEFAULT_SETTINGS = Object.freeze({
  wakeTime: "07:00",
  currentBedtime: "21:00",
  targetBedtime: "19:00",
  shiftMinutes: 15,
  nightsPerStep: 2,
});

export function localDateKey(date = new Date()) {
  const value = new Date(date);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function timeToMinutes(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function dateAtTime(date, time, dayOffset = 0) {
  const result = new Date(date);
  const minutes = timeToMinutes(time);
  result.setHours(0, 0, 0, 0);
  result.setDate(result.getDate() + dayOffset);
  result.setMinutes(minutes);
  return result;
}

function localDayNumber(date) {
  const value = new Date(date);
  return Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()) / 86400000;
}

export function getBedtimeForDate(settings, date = new Date()) {
  const started = new Date(`${settings.planStartDate}T12:00:00`);
  const elapsedDays = Math.max(0, localDayNumber(date) - localDayNumber(started));
  const completedSteps = Math.floor(elapsedDays / Number(settings.nightsPerStep));
  const startingMinutes = timeToMinutes(settings.currentBedtime);
  const targetMinutes = timeToMinutes(settings.targetBedtime);
  const shiftedMinutes = startingMinutes - completedSteps * Number(settings.shiftMinutes);
  const bedtimeMinutes = Math.max(targetMinutes, shiftedMinutes);
  const hours = String(Math.floor(bedtimeMinutes / 60)).padStart(2, "0");
  const minutes = String(bedtimeMinutes % 60).padStart(2, "0");
  return dateAtTime(date, `${hours}:${minutes}`);
}

function sameLocalDay(value, date) {
  return localDateKey(value) === localDateKey(date);
}

function sortByStart(left, right) {
  return new Date(left.start) - new Date(right.start);
}

export function getDayState(settings, logs, date = new Date()) {
  const dayLogs = logs.filter((log) => sameLocalDay(log.start, date)).sort(sortByStart);
  const naps = dayLogs.filter((log) => log.type === "nap");
  const active = logs.find((log) => !log.end) || null;
  const endedToday = logs
    .filter((log) => log.end && sameLocalDay(log.end, date))
    .sort((left, right) => new Date(left.end) - new Date(right.end));
  const morningNight = [...endedToday].reverse().find((log) => log.type === "night");
  const scheduledWake = dateAtTime(date, settings.wakeTime);
  const actualWake = morningNight ? new Date(morningNight.end) : scheduledWake;
  const lastEnded = endedToday[endedToday.length - 1];

  return {
    active,
    actualWake,
    wakeWasLogged: Boolean(morningNight),
    lastWake: lastEnded ? new Date(lastEnded.end) : actualWake,
    naps,
    completedNaps: naps.filter((log) => log.end),
  };
}

function addMinutes(date, minutes) {
  return new Date(new Date(date).getTime() + minutes * MINUTE);
}

function bedtimeRecommendation(lastWake, napCount, plannedBedtime) {
  const minimumWindow = napCount >= PROFILE.maxNaps ? 90 : 120;
  const earliestBedtime = addMinutes(lastWake, minimumWindow);
  const latestBedtime = addMinutes(lastWake, PROFILE.maxFinalWakeWindow);

  if (plannedBedtime < earliestBedtime) return earliestBedtime;
  if (plannedBedtime > latestBedtime) return latestBedtime;
  return new Date(plannedBedtime);
}

export function nextFromState(lastWake, napCount, plannedBedtime) {
  const wake = new Date(lastWake);
  const bedtime = new Date(plannedBedtime);

  if (napCount < 3) {
    return {
      kind: "nap",
      napNumber: napCount + 1,
      due: addMinutes(wake, PROFILE.wakeWindows[napCount]),
      durationMinutes: PROFILE.napDurations[napCount],
    };
  }

  const minutesUntilPlannedBed = (bedtime - wake) / MINUTE;

  if (napCount === 3 && minutesUntilPlannedBed > PROFILE.maxFinalWakeWindow) {
    const normalStart = addMinutes(wake, PROFILE.wakeWindows[3]);
    const latestUsefulStart = addMinutes(
      bedtime,
      -PROFILE.napDurations[3] - PROFILE.fourthNapFinalWakeWindow,
    );
    const due = new Date(Math.min(normalStart.getTime(), latestUsefulStart.getTime()));
    const bridgeWindow = (due - wake) / MINUTE;

    if (bridgeWindow >= PROFILE.minimumBridgeWindow) {
      return {
        kind: "nap",
        napNumber: 4,
        due,
        durationMinutes: PROFILE.napDurations[3],
        bridge: true,
      };
    }
  }

  return {
    kind: "night",
    due: bedtimeRecommendation(wake, napCount, bedtime),
  };
}

export function getNextRecommendation(settings, logs, date = new Date()) {
  const state = getDayState(settings, logs, date);

  if (state.active) {
    const start = new Date(state.active.start);

    if (state.active.type === "night") {
      const startMinutes = start.getHours() * 60 + start.getMinutes();
      const wakeMinutes = timeToMinutes(settings.wakeTime);
      const dayOffset = startMinutes < wakeMinutes ? 0 : 1;
      return {
        kind: "night",
        active: true,
        due: dateAtTime(start, settings.wakeTime, dayOffset),
        startedAt: start,
      };
    }

    const napIndex = state.naps.findIndex((nap) => nap.id === state.active.id);
    const napNumber = Math.max(1, napIndex + 1);
    const durationMinutes = PROFILE.napDurations[Math.min(napNumber - 1, PROFILE.napDurations.length - 1)];
    return {
      kind: "nap",
      napNumber,
      active: true,
      due: addMinutes(start, durationMinutes),
      startedAt: start,
      durationMinutes,
    };
  }

  const plannedBedtime = getBedtimeForDate(settings, date);
  const now = new Date(date);
  const next = nextFromState(state.lastWake, state.completedNaps.length, plannedBedtime);

  // If tracking starts near bedtime, do not recommend a stale daytime nap.
  if (next.kind === "nap" && now >= addMinutes(plannedBedtime, -30)) {
    return {
      kind: "night",
      due: plannedBedtime,
      active: false,
      startedAt: state.lastWake,
    };
  }

  return {
    ...next,
    active: false,
    startedAt: state.lastWake,
  };
}

export function buildFutureEvents(settings, logs, date = new Date()) {
  const state = getDayState(settings, logs, date);
  if (state.active) return [];

  const events = [];
  const plannedBedtime = getBedtimeForDate(settings, date);
  let lastWake = state.lastWake;
  let napCount = state.completedNaps.length;

  for (let index = 0; index < 5; index += 1) {
    const next = nextFromState(lastWake, napCount, plannedBedtime);

    if (next.kind === "night") {
      events.push({ ...next, label: "Bedtime" });
      break;
    }

    const end = addMinutes(next.due, next.durationMinutes);
    events.push({ ...next, end, label: next.bridge ? "Bridge nap" : `Nap ${next.napNumber}` });
    lastWake = end;
    napCount += 1;
  }

  return events;
}

export function getNapMinutesToday(logs, date = new Date()) {
  const now = new Date(date);
  return Math.round(
    logs
      .filter((log) => log.type === "nap" && sameLocalDay(log.start, now))
      .reduce((total, log) => {
        const start = new Date(log.start);
        const end = log.end ? new Date(log.end) : now;
        return total + Math.max(0, end - start) / MINUTE;
      }, 0),
  );
}
