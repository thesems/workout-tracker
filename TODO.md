# Fitness improvements

## Current fixes
- [x] Reorder exercises in templates.
- [x] Keep modal headers/Close buttons and the top of long exercise lists reachable.
- [x] Remove the automatic-save/drag instruction notice.
- [x] Remove exercise name from the rest overlay.
- [x] Expire removed-set Undo after 30 seconds, including after reload.
- [x] Apply edited weight and reps to subsequent unfinished sets.
- [x] Configure rest duration per exercise in templates.
- [x] Support decimal weights such as 7.5.

## Later features
- [ ] Record exercise feel (weak / ok / strong), effort/tension, rushed sets or poor form; use this to retain weight/reps next workout.
- [ ] Add exercise explanations: muscles trained, intensity, technique information, compound/isolation.

## Verification
- Automated suite: `npm test`.
- Disposable Chromium mobile checks: template order/settings, decimal weights and later-set updates, rest overlay, 30-second Undo expiry, long exercise picker/history scrolling at small viewport sizes.
