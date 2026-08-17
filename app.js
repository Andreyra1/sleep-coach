import {
  DEFAULT_SETTINGS,
  buildFutureEvents,
  getBedtimeForDate,
  getDayState,
  getNapMinutesToday,
  getNextRecommendation,
  localDateKey,
  timeToMinutes,
} from "./schedule.js";

const SETTINGS_KEY = "nightingale-settings-v1";
const LOGS_KEY = "nightingale-sleep-logs-v1";
const app = document.querySelector("#app");
const settingsDialog = document.querySelector("#settingsDialog");
const settingsForm = document.querySelector("#settingsForm");

let settings = loadSettings();
let logs = loadLogs();
let firstRender = true;

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    return {
      ...DEFAULT_SETTINGS,
      planStartDate: localDateKey(),
      ...saved,
    };
  } catch {
    return { ...DEFAULT_SETTINGS, planStartDate: localDateKey() };
  }
}

function loadLogs() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOGS_KEY));
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function persist() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  localStorage.setItem(LOGS_KEY, JSON.stringify(logs));
}

function createId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatClock(date) {
  return new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" }).format(new Date(date));
}

function formatDate(date) {
  return new Intl.DateTimeFormat([], { weekday: "long", month: "short", day: "numeric" }).format(date);
}

function compactDuration(milliseconds) {
  const totalMinutes = Math.max(0, Math.ceil(milliseconds / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes}m`;
  if (!minutes) return `${hours}h`;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

function elapsedDuration(milliseconds) {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? `${hours}h ${String(minutes).padStart(2, "0")}m` : `${minutes}m`;
}

function timeInputValue(date) {
  const value = new Date(date);
  return `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
}

function describeRemaining(due, now) {
  const remaining = new Date(due) - now;
  return remaining > 0 ? compactDuration(remaining) : "now";
}

function getStatusView(now, recommendation, state) {
  const due = new Date(recommendation.due);
  const remaining = due - now;
  const start = new Date(recommendation.startedAt);
  const total = Math.max(1, due - start);
  const elapsed = Math.max(0, now - start);
  const progress = Math.min(1, elapsed / total);

  if (recommendation.active) {
    const isNight = recommendation.kind === "night";
    return {
      mode: "sleeping",
      kicker: isNight ? "NIGHT SLEEP" : `NAP ${recommendation.napNumber}`,
      title: remaining > 0 ? (isNight ? "Morning is on its way" : "Rest in progress") : "Suggested wake time",
      countdown: describeRemaining(due, now),
      countdownLabel: remaining > 0 ? "sleep left" : "wake gently",
      detail: `${elapsedDuration(now - start)} asleep &middot; Aim for ${formatClock(due)}`,
      button: "Wake up",
      action: "wake-up",
      progress,
    };
  }

  const isNight = recommendation.kind === "night";
  const napLabel = recommendation.bridge ? "bridge nap" : `nap ${recommendation.napNumber}`;
  return {
    mode: "awake",
    kicker: `AWAKE &middot; ${elapsedDuration(now - state.lastWake)}`,
    title: remaining > 0 ? `${isNight ? "Bedtime" : napLabel} at ${formatClock(due)}` : `${isNight ? "Bedtime" : napLabel} is ready`,
    countdown: describeRemaining(due, now),
    countdownLabel: "wake time left",
    detail: isNight
      ? "A calm routine can begin 20 minutes beforehand."
      : `${recommendation.durationMinutes} minute ${recommendation.bridge ? "reset" : "nap"} suggested.`,
    button: isNight ? "Start night sleep" : recommendation.bridge ? "Start bridge nap" : "Start nap",
    action: "start-sleep",
    progress,
  };
}

function timelineMarkup(now, state) {
  const actualNaps = state.naps;
  const future = buildFutureEvents(settings, logs, now);
  const wakeLabel = state.wakeWasLogged ? "Actual wake" : "Usual wake";

  const wakeRow = `
    <li class="timeline-row complete">
      <span class="timeline-dot"></span>
      <div><strong>Morning wake</strong><small>${wakeLabel}</small></div>
      <time>${formatClock(state.actualWake)}</time>
    </li>`;

  const actualRows = actualNaps
    .map((nap, index) => {
      const end = nap.end ? formatClock(nap.end) : "sleeping";
      return `
        <li class="timeline-row ${nap.end ? "complete" : "current"}">
          <span class="timeline-dot"></span>
          <div><strong>Nap ${index + 1}</strong><small>Actual</small></div>
          <time>${formatClock(nap.start)} - ${end}</time>
          <button class="delete-log" type="button" data-action="delete-log" data-id="${nap.id}" aria-label="Delete nap ${index + 1}">&times;</button>
        </li>`;
    })
    .join("");

  const futureRows = future
    .map((event, index) => {
      const time = event.end ? `${formatClock(event.due)} - ${formatClock(event.end)}` : formatClock(event.due);
      return `
        <li class="timeline-row ${index === 0 ? "next" : ""}">
          <span class="timeline-dot"></span>
          <div><strong>${event.label}</strong><small>${event.bridge ? "Short transition nap" : "Suggested"}</small></div>
          <time>${time}</time>
        </li>`;
    })
    .join("");

  const activeNight = state.active?.type === "night"
    ? `
      <li class="timeline-row current">
        <span class="timeline-dot"></span>
        <div><strong>Night sleep</strong><small>Sleeping now</small></div>
        <time>from ${formatClock(state.active.start)}</time>
        <button class="delete-log" type="button" data-action="delete-log" data-id="${state.active.id}" aria-label="Delete night sleep">&times;</button>
      </li>`
    : "";

  return `<ol class="timeline">${wakeRow}${actualRows}${activeNight}${futureRows}</ol>`;
}

function findNextShift(now, todayBedtime) {
  for (let days = 1; days <= Number(settings.nightsPerStep) + 1; days += 1) {
    const candidate = new Date(now);
    candidate.setDate(candidate.getDate() + days);
    const candidateBedtime = getBedtimeForDate(settings, candidate);
    if (timeInputValue(candidateBedtime) !== timeInputValue(todayBedtime)) return days;
  }
  return null;
}

function bedtimePlanMarkup(now) {
  const tonight = getBedtimeForDate(settings, now);
  const starting = timeToMinutes(settings.currentBedtime);
  const target = timeToMinutes(settings.targetBedtime);
  const current = tonight.getHours() * 60 + tonight.getMinutes();
  const totalShift = Math.max(1, starting - target);
  const completedShift = Math.max(0, starting - current);
  const progress = Math.min(100, Math.round((completedShift / totalShift) * 100));
  const nextShift = findNextShift(now, tonight);
  const shiftText = current <= target
    ? "Goal bedtime reached"
    : `${settings.shiftMinutes} min earlier in ${nextShift} ${nextShift === 1 ? "night" : "nights"}`;

  return `
    <section class="bedtime-card">
      <div class="moon-mark" aria-hidden="true"><span></span></div>
      <div class="bedtime-copy">
        <p class="eyebrow">GENTLE BEDTIME SHIFT</p>
        <div class="bedtime-title"><h2>Tonight, ${formatClock(tonight)}</h2><span>Goal ${formatClock(getBedtimeForDate({ ...settings, currentBedtime: settings.targetBedtime }, now))}</span></div>
        <div class="shift-track"><span style="width: ${progress}%"></span></div>
        <p>${shiftText}. Actual naps may adjust tonight's recommendation.</p>
      </div>
    </section>`;
}

function render() {
  const now = new Date();
  const state = getDayState(settings, logs, now);
  const recommendation = getNextRecommendation(settings, logs, now);
  const status = getStatusView(now, recommendation, state);
  const napMinutes = getNapMinutesToday(logs, now);
  const napGoal = 195;
  const sleepProgress = Math.min(100, Math.round((napMinutes / napGoal) * 100));

  app.innerHTML = `
    <header class="topbar">
      <div>
        <p class="brand">Nightingale</p>
        <p class="today">${formatDate(now)} &middot; 5 months</p>
      </div>
      <button class="icon-button settings-button" type="button" data-action="open-settings" aria-label="Open sleep plan settings">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.25A3.25 3.25 0 1 0 12 8.75a3.25 3.25 0 0 0 0 6.5Z"/><path d="M19.4 13.5c.05-.32.1-.98.1-1.5s-.05-1.18-.1-1.5l2-1.55-1.9-3.3-2.45.98c-.77-.62-1.62-1.12-2.55-1.47L14.15 2h-4.3L9.5 5.16c-.93.35-1.78.85-2.55 1.47L4.5 5.65l-1.9 3.3 2 1.55c-.05.32-.1.98-.1 1.5s.05 1.18.1 1.5l-2 1.55 1.9 3.3 2.45-.98c.77.62 1.62 1.12 2.55 1.47L9.85 22h4.3l.35-3.16c.93-.35 1.78-.85 2.55-1.47l2.45.98 1.9-3.3-2-1.55Z"/></svg>
      </button>
    </header>

    <section class="status-card ${status.mode}" style="--progress: ${status.progress * 360}deg">
      <div class="status-copy">
        <p class="eyebrow">${status.kicker}</p>
        <h1>${status.title}</h1>
        <p>${status.detail}</p>
      </div>
      <div class="timer-ring" aria-label="${status.countdown} ${status.countdownLabel}">
        <div><strong>${status.countdown}</strong><span>${status.countdownLabel}</span></div>
      </div>
      <button class="track-button" type="button" data-action="${status.action}">
        <span class="button-icon">${status.mode === "sleeping" ? "&#9728;" : "&#9680;"}</span>
        ${status.button}
      </button>
    </section>

    ${bedtimePlanMarkup(now)}

    <section class="summary-grid">
      <article class="summary-card">
        <div class="summary-label"><span>Nap sleep</span><small>Goal 3h 15m</small></div>
        <strong>${compactDuration(napMinutes * 60000)}</strong>
        <div class="mini-track"><span style="width: ${sleepProgress}%"></span></div>
      </article>
      <article class="summary-card">
        <div class="summary-label"><span>Wake rhythm</span><small>5 month guide</small></div>
        <strong>1h 45 - 2h 30</strong>
        <p>Windows lengthen through the day</p>
      </article>
    </section>

    <section class="day-card">
      <div class="section-heading">
        <div><p class="eyebrow">ADAPTS AS YOU TRACK</p><h2>Today's rhythm</h2></div>
        <span class="live-pill"><i></i> Live plan</span>
      </div>
      ${timelineMarkup(now, state)}
    </section>

    <p class="guidance">Use sleepy cues alongside the clock. This coach gives age-based starting points, not medical advice. Always use a firm, flat, empty sleep space and place baby on their back.</p>
  `;

  if (firstRender) {
    app.classList.add("first-render");
    window.setTimeout(() => app.classList.remove("first-render"), 600);
    firstRender = false;
  }
}

function startSleep() {
  if (logs.some((log) => !log.end)) return;
  const recommendation = getNextRecommendation(settings, logs, new Date());
  logs.push({
    id: createId(),
    type: recommendation.kind === "night" ? "night" : "nap",
    start: new Date().toISOString(),
    end: null,
  });
  persist();
  render();
}

function wakeUp() {
  const active = logs.find((log) => !log.end);
  if (!active) return;
  active.end = new Date().toISOString();
  persist();
  render();
}

function openSettings() {
  settingsForm.elements.wakeTime.value = settings.wakeTime;
  settingsForm.elements.currentBedtime.value = settings.currentBedtime;
  settingsForm.elements.targetBedtime.value = settings.targetBedtime;
  settingsForm.elements.nightsPerStep.value = String(settings.nightsPerStep);
  settingsDialog.showModal();
}

function deleteLog(id) {
  const log = logs.find((entry) => entry.id === id);
  if (!log) return;
  if (!confirm("Remove this sleep entry? The rest of today's plan will recalculate.")) return;
  logs = logs.filter((entry) => entry.id !== id);
  persist();
  render();
}

document.addEventListener("click", (event) => {
  const control = event.target.closest("[data-action]");
  if (!control) return;

  const actions = {
    "start-sleep": startSleep,
    "wake-up": wakeUp,
    "open-settings": openSettings,
    "close-settings": () => settingsDialog.close(),
    "delete-log": () => deleteLog(control.dataset.id),
    "reset-data": () => {
      if (!confirm("Clear all tracked sleep? Your bedtime settings will stay.")) return;
      logs = [];
      persist();
      settingsDialog.close();
      render();
    },
  };

  actions[control.dataset.action]?.();
});

settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(settingsForm);
  const currentBedtime = String(data.get("currentBedtime"));
  const targetBedtime = String(data.get("targetBedtime"));

  if (timeToMinutes(targetBedtime) > timeToMinutes(currentBedtime)) {
    alert("Choose a goal bedtime that is earlier than the current bedtime.");
    return;
  }

  const planChanged = currentBedtime !== settings.currentBedtime || targetBedtime !== settings.targetBedtime;
  settings = {
    ...settings,
    wakeTime: String(data.get("wakeTime")),
    currentBedtime,
    targetBedtime,
    nightsPerStep: Number(data.get("nightsPerStep")),
    planStartDate: planChanged ? localDateKey() : settings.planStartDate,
  };
  persist();
  settingsDialog.close();
  render();
});

settingsDialog.addEventListener("click", (event) => {
  if (event.target === settingsDialog) settingsDialog.close();
});

render();
setInterval(render, 15000);

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("./sw.js");
}
