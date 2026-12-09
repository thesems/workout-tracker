// Absolute deadlines keep timers accurate when the tab sleeps or is reloaded.
export function startRest(afterSetId, now = Date.now(), seconds = 60) {
  const duration = Number.isFinite(seconds) ? Math.max(0, Math.min(3600, Math.round(seconds))) : 60;
  if (!duration) return null;
  return { afterSetId, startedAt: now, endsAt: now + duration * 1000, totalSeconds: duration };
}

export function restState(timer, now = Date.now()) {
  if (!timer || !Number.isFinite(timer.startedAt) || !Number.isFinite(timer.endsAt) || timer.endsAt <= timer.startedAt || !Number.isFinite(timer.totalSeconds) || timer.totalSeconds <= 0 || timer.endsAt <= now) return null;
  return {
    remaining: Math.ceil((timer.endsAt - now) / 1000),
    total: timer.totalSeconds,
    progress: Math.max(0, Math.min(100, (now - timer.startedAt) / (timer.endsAt - timer.startedAt) * 100)),
  };
}

export function extendRest(timer, now = Date.now()) {
  if (!restState(timer, now)) return null;
  return { ...timer, endsAt: timer.endsAt + 30000, totalSeconds: timer.totalSeconds + 30 };
}

export function restClock(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
