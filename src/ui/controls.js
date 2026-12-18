// Keyboard, mouse, touch, and the short on-screen label. Director mode and ?hud=0 show nothing at all.
const HINT = 'W / S drive · A / D steer · Space brake · R Jeep to start · Shift+R restart all · Drag to look · V camera · F frame · F2 developer · K lightning · N rain · H photo · M sound · ? keys';
const SHOT_KEYS = { Digit1: 'drone', Digit2: 'trackside', Digit3: 'bridge', Digit4: 'interior', Digit5: 'tunnel' };
const SHOT_NAMES = { drone: '1  Drone', trackside: '2  Trackside', bridge: '3  Viaduct', interior: '4  Window seat', tunnel: '5  Tunnel exit' };
const CLICK_SLOP = 6;   // pixels a press may wander and still count as a click or a tap

export function createControls({ element, hud, onGesture, onSelect, onCab, onDirector, onMute, onLook, isDirector, isPhoto, onPhoto, onLeavePhoto }) {
  const held = new Set();
  let dragging = false;
  let dragged = 0;
  let pressedAt = null;
  let hintTimer = 0;

  const root = document.createElement('div');
  root.id = 'hud';
  root.innerHTML = '<div class="label"></div><div class="hint"></div>';
  if (hud) document.body.appendChild(root);
  const label = root.querySelector('.label');
  const hint = root.querySelector('.hint');
  hint.textContent = HINT;

  /** A camera's name for a moment; the list of keys only when asked for (and once when the ride starts). */
  function reveal(text, seconds = 3, keys = false) {
    if (!hud || isDirector() || isPhoto?.()) return;
    label.textContent = text;
    root.classList.toggle('keys', keys);
    root.classList.add('show');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => root.classList.remove('show'), seconds * 1000);
  }

  function syncDirector() {
    const on = isDirector();
    document.body.classList.toggle('director', on);
    if (on) {
      root.classList.remove('show');
      if (document.pointerLockElement) document.exitPointerLock();
    }
  }

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    onGesture();
    if (e.repeat) return;
    if (e.code === 'KeyH') { if (!isDirector()) { root.classList.remove('show'); onPhoto?.(); } }
    else if (e.code === 'Escape') onLeavePhoto?.();
    else if (e.key === '?') reveal('Controls', 6, true);
    else if (e.code === 'KeyM') { const muted = onMute(); reveal(muted ? 'Sound off' : 'Sound on', 2); }

  });
  addEventListener('keyup', (e) => held.delete(e.code));
  addEventListener('blur', () => { held.clear(); dragging = false; });

  element.addEventListener('pointerdown', (e) => {
    onGesture();
    if (e.button !== 0) return;
    dragging = true; dragged = 0;
    pressedAt = { x: e.clientX, y: e.clientY };
  });
  addEventListener('pointerup', (e) => {
    if (dragging && dragged < CLICK_SLOP && !isDirector()) {
      // In photo mode a click or a tap is the way back. Otherwise it captures the mouse for free look.
      if (isPhoto?.()) onLeavePhoto?.();
      else if (e.pointerType !== 'touch' && !document.pointerLockElement) element.requestPointerLock?.();
    }
    dragging = false;
  });
  addEventListener('pointercancel', () => { dragging = false; });
  addEventListener('pointermove', (e) => {
    const locked = document.pointerLockElement === element;
    if (!dragging && !locked) return;
    if (dragging && pressedAt) dragged = Math.max(dragged, Math.hypot(e.clientX - pressedAt.x, e.clientY - pressedAt.y));
    if (locked) dragged += Math.abs(e.movementX) + Math.abs(e.movementY);
    onLook(e.movementX * 0.0023, e.movementY * 0.0021);
  });
  // The browser keeps the first Esc of a captured mouse to itself, so letting go must also leave photo mode.
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && isPhoto?.()) onLeavePhoto?.(); });

  if (hud) setTimeout(() => reveal('Manual', 7, true), 1400);

  return {
    /** -1..1 throttle from W/S. */
    get throttle() { return (held.has('KeyW') ? 1 : 0) - (held.has('KeyS') ? 1 : 0); },
    reveal,
    syncDirector,
  };
}
