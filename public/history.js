// Match stable exercise IDs so similarly named exercises never share logs.
export function previousExerciseSessions(workouts, exerciseId, limit = 3, excludeId) {
  return workouts.filter(workout => workout.id !== excludeId && workout.endedAt)
    .map(workout => ({ workout, items: (workout.items || []).filter(item => item.exerciseId === exerciseId && item.sets?.some(set => set.done)) }))
    .filter(session => session.items.length)
    .sort((a, b) => Date.parse(b.workout.endedAt) - Date.parse(a.workout.endedAt))
    .slice(0, limit);
}

export function historyColumns(sets, type) {
  const columns = [];
  if (type !== 'distance-time' || sets.some(set => set.kg > 0 || set.reps > 0)) columns.push(['kg', 'KG'], ['reps', 'REPS']);
  if (type === 'distance-time' || sets.some(set => set.distanceKm > 0)) columns.push(['distanceKm', 'KM']);
  if (type === 'distance-time' || sets.some(set => set.seconds > 0)) columns.push(['seconds', 'TIME']);
  if (sets.some(set => set.rpe !== null && set.rpe !== undefined)) columns.push(['rpe', 'RPE']);
  return columns;
}
