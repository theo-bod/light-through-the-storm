// Moves the loading screen on. index.html holds its markup and styles, so it is up before this script runs.
// The golden line is laid a stage at a time as the ride is built, with the train following it. Most stages
// block the main thread, so each one starts a transform transition sized to how long it should take: the
// compositor carries it through the block, and the next stage picks the line up from wherever it has got to.

// [words on screen, milliseconds measured on an RTX 4060]. Each stage's share of the line follows these.
const STAGES = {
  boiler: ['Lighting the boiler', 600],
  survey: ['Surveying the line', 100],
  structures: ['Raising the viaduct', 310],
  train: ['Coupling the carriages', 1820],
  vegetation: ['Sowing the wheat', 1360],
  effects: ['Raising steam', 300],
  world: ['Laying the track', 1300],
  shaders: ['Painting the golden hour', 1200],
  frames: ['Waiting for the signal', 2500],
};
const TOTAL = Object.values(STAGES).reduce((sum, [, ms]) => sum + ms, 0);
// A stage stops a little short of its share until it is really over, so a slow machine is never shown ahead.
const HOLD_BACK = 0.1;
const EASE = 'cubic-bezier(0.3, 0.55, 0.45, 1)';
// Where the front of the engine stands, as a share of the window's width, with nothing built and with all of it.
const FROM = 0.22;
const TO = 0.86;
const LEAD = 0.03;   // the line is always laid a little way ahead of the engine

/** Resolves once the screen has had a chance to paint. Hidden tabs get no animation frames, hence the timer. */
const painted = () => new Promise((resolve) => {
  const fallback = setTimeout(resolve, 120);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(fallback); resolve(); }, 0));
});

export function createLoader() {
  const root = document.getElementById('gl-loader');
  if (!root) return { stage: async () => {}, arrive: async () => {}, reveal() {}, remove() {}, times: [] };
  const rail = root.querySelector('.ld-rail');
  const laid = rail.querySelector('i');
  const train = root.querySelector('.ld-train');
  const words = root.querySelector('.ld-stage');
  const times = [];
  let progress = 0;

  function move(to, ms, lineAll = false) {
    progress = to;
    const front = FROM + (TO - FROM) * to;
    const transition = `transform ${Math.round(ms)}ms ${EASE}`;
    train.style.transition = transition;
    laid.style.transition = transition;
    train.style.transform = `translate3d(${(front * innerWidth).toFixed(1)}px, 0, 0)`;
    laid.style.transform = `scaleX(${lineAll ? 1 : (front + LEAD).toFixed(4)})`;
    rail.setAttribute('aria-valuenow', String(Math.round(to * 100)));
  }
  const onResize = () => move(progress, 0);
  addEventListener('resize', onResize);
  move(0, 0);

  function remove() {
    removeEventListener('resize', onResize);
    root.remove();
  }

  return {
    /** [stage, milliseconds since the page began to load]: for checking the weights above. */
    times,
    /** Call before the work of a stage. Resolves once the new words and the move are on their way to the screen. */
    async stage(key) {
      if (!STAGES[key]) return;
      let before = 0;
      for (const [name, [, ms]] of Object.entries(STAGES)) { if (name === key) break; before += ms; }
      const [text, ms] = STAGES[key];
      times.push([key, Math.round(performance.now())]);
      words.textContent = text;
      move(Math.max(progress, (before + ms * (1 - HOLD_BACK)) / TOTAL), ms * 1.15);
      await painted();
    },
    /** Everything is built: the line runs on to the far side before the picture comes up. */
    async arrive() {
      times.push(['arrive', Math.round(performance.now())]);
      words.textContent = 'All aboard';
      move(1, 420, true);
      await new Promise((resolve) => setTimeout(resolve, 480));
    },
    /** Fades away over the live picture, then leaves the page so that nothing goes on animating under the ride. */
    reveal() {
      root.classList.add('gone');
      setTimeout(remove, 1300);
    },
    remove,
  };
}
