const SETTINGS = 'ramo-rest-alert-settings-v1';
const DELIVERED = 'ramo-rest-alert-delivered-v1';
const MAX_DELAY = 5 * 60 * 1000;

// Device-local preferences and deduplication; no credentials or relay changes.
export function createRestAlerts(scope = globalThis) {
  const read = (key, fallback) => { try { return JSON.parse(scope.localStorage?.getItem(key) || 'null') ?? fallback; } catch { return fallback; } };
  const write = (key, value) => { try { scope.localStorage?.setItem(key, JSON.stringify(value)); } catch {} };
  const saved = read(SETTINGS, {});
  let sound = saved.sound !== false, notifications = saved.notifications === true, audio;
  const restored = read(DELIVERED, []), delivered = new Set(Array.isArray(restored) ? restored.slice(-256) : []);
  const save = () => write(SETTINGS, { sound, notifications });
  const now = () => scope.Date?.now() ?? Date.now();
  function status() {
    const supported = !!scope.Notification && scope.isSecureContext !== false;
    const permission = supported ? scope.Notification.permission : 'unsupported';
    return { sound, supported, permission, notifications: notifications && permission === 'granted', audioSupported: !!(scope.AudioContext || scope.webkitAudioContext) };
  }
  function prime() {
    if (!sound) return Promise.resolve(false);
    try {
      const Context = scope.AudioContext || scope.webkitAudioContext;
      if (!Context) return Promise.resolve(false);
      if (!audio || audio.state === 'closed') audio = new Context();
      // Called directly from a tap, before saving a set or any other await.
      return Promise.resolve(audio.resume()).then(() => audio.state === 'running').catch(() => false);
    } catch { return Promise.resolve(false); }
  }
  function chime() {
    if (!sound || audio?.state !== 'running') return false;
    try {
      [880, 1108, 1318].forEach((frequency, index) => {
        const oscillator = audio.createOscillator(), gain = audio.createGain(), start = audio.currentTime + index * 0.2;
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
        oscillator.connect(gain); gain.connect(audio.destination);
        oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
        oscillator.start(start); oscillator.stop(start + 0.19);
      });
      return true;
    } catch { return false; }
  }
  async function showNotification(tag, data = {}) {
    if (!status().notifications) return false;
    const options = { body: 'Time for your next set.', tag, silent: false, data: { type: 'rest-complete', ...data } };
    try {
      const registration = await scope.navigator?.serviceWorker?.getRegistration();
      if (registration?.showNotification) await registration.showNotification('Rest complete', options);
      else new scope.Notification('Rest complete', options);
      return true;
    } catch { return false; }
  }
  function emit(tag, data) {
    chime();
    try { scope.navigator?.vibrate?.([180, 80, 180]); } catch {}
    return showNotification(tag, data);
  }
  function poll(drafts) {
    const completed = [], time = now();
    for (const draft of drafts) for (const item of draft.items || []) {
      const timer = item.restTimer;
      if (!timer || !Number.isFinite(timer.startedAt) || !Number.isFinite(timer.endsAt) || timer.endsAt <= timer.startedAt || timer.endsAt > time || !item.sets?.some(set => set.id === timer.afterSetId && set.done)) continue;
      const key = JSON.stringify([draft.id, item.id, timer.afterSetId, timer.startedAt]);
      // Reload the shared ledger so another open tab does not repeat an alert.
      const shared = read(DELIVERED, []);
      if (Array.isArray(shared)) for (const key of shared) delivered.add(key);
      if (delivered.has(key)) continue;
      delivered.add(key);
      while (delivered.size > 256) delivered.delete(delivered.values().next().value);
      write(DELIVERED, [...delivered]);
      // Do not announce abandoned timers from an earlier day on launch.
      if (time - timer.endsAt > MAX_DELAY) continue;
      completed.push({ draft, item });
      void emit('ramo-rest:' + key, { workoutId: draft.id, itemId: item.id });
    }
    return completed;
  }
  function enableNotifications() {
    if (!status().supported) return Promise.resolve('unsupported');
    if (scope.Notification.permission === 'denied') return Promise.resolve('denied');
    // Keep requestPermission inside the user's click activation.
    try {
      const request = scope.Notification.permission === 'granted' ? Promise.resolve('granted') : scope.Notification.requestPermission();
      return Promise.resolve(request).then(permission => { notifications = permission === 'granted'; save(); return permission; }).catch(() => 'unavailable');
    } catch { return Promise.resolve('unavailable'); }
  }
  return {
    status, prime, poll, enableNotifications,
    setSound(enabled) { sound = !!enabled; save(); },
    disableNotifications() { notifications = false; save(); },
    async test() { const audible = await prime(); await emit('ramo-rest-test'); return audible; },
  };
}
