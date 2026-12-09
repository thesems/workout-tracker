// Strong imports and custom exercises share these names, including older spellings.
export function isDistanceExercise(name) {
  return /\b(?:treadmill|threadmill)\b/i.test(name) ||
    /\b(?:cycle|cycling|bicycle|bike)\b.*\b(?:indoor|stationary)\b|\b(?:indoor|stationary)\b.*\b(?:cycle|cycling|bicycle|bike)\b/i.test(name);
}

export function exerciseType(exercise) {
  if (exercise && typeof exercise === 'object' && ['strength', 'distance-time'].includes(exercise.measurementType)) return exercise.measurementType;
  return isDistanceExercise(typeof exercise === 'string' ? exercise : exercise?.name || '') ? 'distance-time' : 'strength';
}

export function parseSetInput(raw, key) {
  if (!['kg', 'reps', 'distanceKm', 'seconds'].includes(key)) throw new Error('Unknown measurement');
  if (raw === '') return null;
  const value = Number(key === 'kg' ? raw.replace(',', '.') : raw);
  if (!Number.isFinite(value) || value < 0) throw new Error('Enter a number of zero or more.');
  if (key === 'reps' && !Number.isSafeInteger(value)) throw new Error('Enter a whole number of repetitions.');
  const stored = key === 'seconds' ? value * 60 : value;
  if (!Number.isFinite(stored)) throw new Error('This number is too large.');
  return stored;
}

export function formatSeconds(value) {
  if (!Number.isFinite(value) || value < 0) return '—';
  const seconds = Number(value.toFixed(2)), hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60), rest = Number((seconds % 60).toFixed(2));
  return [hours ? `${hours} hr` : '', minutes ? `${minutes} min` : '', rest || !hours && !minutes ? `${rest} sec` : ''].filter(Boolean).join(' ');
}

export function unfinishedSets(workout) {
  return workout.items.reduce((count, item) => count + item.sets.filter(set => !set.done).length, 0);
}

export function newSet(exercise, previous) {
  const fields = exerciseType(exercise) === 'distance-time' ? ['distanceKm', 'seconds'] : ['kg', 'reps'];
  return Object.fromEntries([...fields.map(key => [key, previous?.[key] ?? null]), ['done', false]]);
}

// Pointer events support mouse, touch and pen with the same drag interaction.
export function enableExerciseReordering(root, { move, cancel, canStart = () => true }) {
  let drag;
  function begin() {
    if (!drag || drag.started || !drag.card.isConnected) return;
    const { card } = drag, rect = card.getBoundingClientRect();
    drag.started = true;
    drag.offset = drag.y - rect.top;
    drag.placeholder = document.createElement('div');
    drag.placeholder.className = 'exercise-placeholder';
    drag.placeholder.style.height = `${rect.height}px`;
    card.before(drag.placeholder);
    card.style.width = `${rect.width}px`;
    card.style.left = `${rect.left}px`;
    card.classList.add('dragging');
    document.body.classList.add('reordering');
    position();
    drag.frame = requestAnimationFrame(tick);
  }
  function position() {
    if (!drag?.started) return;
    drag.card.style.top = `${drag.y - drag.offset}px`;
    const cards = [...root.querySelectorAll('[data-exercise-index]')].filter(card => card !== drag.card);
    const next = cards.find(card => drag.y < card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2);
    if (next) next.before(drag.placeholder);
    else if (cards.length) cards.at(-1).after(drag.placeholder);
  }
  function tick() {
    if (!drag?.started) return;
    if (!drag.card.isConnected) { end(true); return; }
    const edge = 90, bottom = window.innerHeight - 90;
    const speed = drag.y < edge ? -Math.min(18, (edge - drag.y) / 4) : drag.y > bottom ? Math.min(18, (drag.y - bottom) / 4) : 0;
    if (speed) { window.scrollBy(0, speed); position(); }
    drag.frame = requestAnimationFrame(tick);
  }
  function end(aborted = false) {
    if (!drag) return;
    const current = drag;
    drag = null;
    clearTimeout(current.timer);
    cancelAnimationFrame(current.frame);
    if (!current.started) return;
    const to = [...root.querySelectorAll('[data-exercise-index],.exercise-placeholder')].filter(node => node !== current.card).indexOf(current.placeholder);
    current.placeholder.remove();
    current.card.classList.remove('dragging');
    current.card.style.removeProperty('width');
    current.card.style.removeProperty('left');
    current.card.style.removeProperty('top');
    document.body.classList.remove('reordering');
    if (aborted) cancel();
    else move(current.from, to);
  }
  root.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-drag-exercise]');
    if (!handle || !event.isPrimary || event.button !== 0 || drag || !canStart()) return;
    const card = handle.closest('[data-exercise-index]');
    drag = { card, from: Number(handle.dataset.dragExercise), pointerId: event.pointerId, y: event.clientY, startY: event.clientY };
    handle.setPointerCapture(event.pointerId);
    drag.timer = setTimeout(begin, 250);
  });
  root.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.y = event.clientY;
    if (Math.abs(drag.y - drag.startY) > 8) begin();
    if (drag.started) { event.preventDefault(); position(); }
  });
  root.addEventListener('pointerup', event => { if (drag?.pointerId === event.pointerId) end(); });
  root.addEventListener('pointercancel', event => { if (drag?.pointerId === event.pointerId) end(true); });
  root.addEventListener('lostpointercapture', () => end(true));
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && drag) { end(true); return; }
    const handle = event.target.closest('[data-drag-exercise]');
    if (!handle || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    if (!canStart()) { event.preventDefault(); return; }
    event.preventDefault();
    const from = Number(handle.dataset.dragExercise), to = from + (event.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= root.querySelectorAll('[data-exercise-index]').length) return;
    move(from, to);
    root.querySelector(`[data-drag-exercise="${to}"]`)?.focus();
  });
}

// Completed sets are history; only later uncompleted strength sets follow an edit.
export function applySetInput(item, index, key, value) {
  const source = item.sets[index];
  source[key] = value;
  const changed = [];
  if (!['kg', 'reps'].includes(key) || value === null) return changed;
  for (let next = index + 1; next < item.sets.length; next++) {
    if (item.sets[next].done) continue;
    Object.assign(item.sets[next], { kg: source.kg, reps: source.reps });
    changed.push(next);
  }
  return changed;
}
