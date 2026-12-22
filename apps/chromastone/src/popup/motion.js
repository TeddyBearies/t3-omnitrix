import { LIGHT_STEP } from './art.js';

// How the goo, Goop and his saucer move. Only the saucer is told where to go; Goop is on a spring under it, so he
// stretches, leans and wobbles after wherever it really is, whether it is flying by itself or being dragged. Frames are
// drawn only while something is moving: once it all settles nothing runs, and after a while with nobody touching the
// popup the saucer stops setting off on its own. Big moves are transforms on whole layers, so the slime is never redrawn
// for them. His base is the pivot of every stretch and lean, so he stays joined to the pool however he is dragged.

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Keyframes for [scaleX, scaleY, lean in degrees]. The lean is what keeps the wobble from looking mechanical. */
const scales = (...steps) => steps.map(([x, y, lean = 0]) => ({ transform: `scale(${x}, ${y}) skewX(${lean}deg)` }));

const AWAKE_FOR = 20000; // ms of gestures after the last sign of life
// What happens on its own, and how often: a name listed twice is twice as likely.
const RESTING = ['pull', 'pull', 'pull', 'spin', 'drip', 'ripple'];
// The saucer's run: [ms, x, y, tilt] from where it rests. Dip, grip and lift, drag him one way and the other, let go.
const PULL = [[0, 0, 0, 0], [300, 0, 6, 0], [800, 0, -9, 0], [1350, -32, -6, -12], [1950, 26, -7, 12], [2350, -3, -3, -3], [2650, 0, 0, 0]];
const FLY_IN = [[0, 120, -6, 18], [420, 0, 0, 0]];
const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

/** Where a run is after `ms`, or null once it is over. */
function along(run, ms) {
  const next = run.findIndex((step) => step[0] > ms);
  if (next < 1) return next === 0 ? run[0].slice(1) : null;
  const [from, ...a] = run[next - 1];
  const [to, ...b] = run[next];
  const t = smooth((ms - from) / (to - from));
  return a.map((v, i) => v + (b[i] - v) * t);
}


export function createGoopMotion(hero) {
  const part = (selector) => hero.querySelector(selector);
  /** The goo has one drawing per layout; this is the one on screen. */
  const shown = (selector) => [...hero.querySelectorAll(selector)].find((el) => el.offsetParent !== null);
  const play = (el, frames, options) => (el && !still() ? el.animate(frames, options) : null);
  const goo = part('.goo-wrap');
  const mascot = part('.mascot');
  const saucer = part('.ufo');
  /** Where the saucer is and where Goop's spring has got to: offsets from rest, in px, and their speeds. */
  const craft = { x: 0, y: 0, tilt: 0 };
  const hold = { x: 0, y: 0, vx: 0, vy: 0 };
  let run = null; // { steps, start }
  let grab = null; // the pointer dragging the saucer: { id, fromX, fromY, x, y, moved }
  let hunting = false;
  let lifted = false; // the main button is under the pointer
  let frame = 0;
  let last = 0;
  let dropped = 0;
  let drops = 0;

  /** A drop breaks off his tip and is drawn up into the saucer. */
  const shed = (now) => {
    dropped = now;
    const lift = hero.querySelectorAll('.lift')[drops++ % 3];
    const x = saucer.offsetLeft + saucer.offsetWidth * 0.476;
    const y = saucer.offsetTop + saucer.offsetWidth * 0.66;
    const at = (dx, dy, scale) => `translate(${x + dx - 4}px, ${y + dy}px) scale(${scale})`;
    play(lift, [{ transform: at(hold.x * 0.7 + 7, 16, 1), opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: at(craft.x, craft.y - 4, 0.3), opacity: 0 }], {
      duration: 520,
      easing: 'cubic-bezier(0.5, 0, 0.8, 0.6)',
    });
  };

  const draw = (now) => {
    const dt = Math.min(0.034, (now - last) / 1000 || 0.016);
    last = now;
    const big = hero.closest('#app').classList.contains('stage') ? 1.3 : 1;

    // where the saucer wants to be
    let target = [0, lifted ? -9 : 0, 0];
    if (grab) target = [grab.x, grab.y, clamp(grab.x * 0.3, -14, 14)];
    else if (hunting) target = [Math.sin(now / 230) * 18 * big, -5, Math.sin(now / 230) * 9];
    else if (run) {
      const at = now < run.start ? run.steps[0].slice(1) : along(run.steps, now - run.start);
      if (at) target = [at[0] * big, at[1] * big, at[2]];
      else run = run.then?.(now) ?? null;
    }
    // it has a little weight of its own, so a drag or a change of plan never makes it jump
    const ease = run && !grab ? 1 : 1 - Math.exp(-dt * 18);
    craft.x += (target[0] - craft.x) * ease;
    craft.y += (target[1] - craft.y) * ease;
    craft.tilt += (target[2] - craft.tilt) * ease;

    // and he is on a loose spring under it
    for (let i = 0; i < 2; i++) {
      const step = dt / 2;
      hold.vx += ((craft.x - hold.x) * 170 - hold.vx * 11) * step;
      hold.vy += ((craft.y - hold.y) * 210 - hold.vy * 10) * step;
      hold.x += hold.vx * step;
      hold.y += hold.vy * step;
    }

    const height = 70 * big; // from his base to his tip
    const tall = clamp(1 - (hold.y / height) * 1.8, 0.8, 1.34);
    const lean = clamp((Math.atan2(-hold.x * 0.75, height) * 180) / Math.PI, -24, 24);
    saucer.style.transform = `translate(${craft.x}px, ${craft.y}px) rotate(${craft.tilt}deg)`;
    mascot.style.transform = `scale(${1 / Math.sqrt(tall)}, ${tall}) skewX(${lean}deg)`;
    // the whole pool gives a little the same way
    goo.style.transform = `scaleY(${1 - hold.y * 0.0022}) skewX(${-hold.x * 0.045}deg)`;
    if (tall > 1.09 && now - dropped > 280) shed(now);

    const settled = !grab && !hunting && !run && Math.abs(craft.x - target[0]) + Math.abs(craft.y - target[1]) < 0.3 &&
      Math.abs(hold.x - craft.x) + Math.abs(hold.y - craft.y) < 0.3 && Math.abs(hold.vx) + Math.abs(hold.vy) < 4;
    if (settled && !lifted) saucer.style.transform = mascot.style.transform = goo.style.transform = '';
    frame = settled ? 0 : requestAnimationFrame(draw);
  };

  const move = () => {
    if (frame || still() || hero.matches('.stuck')) return;
    last = performance.now();
    frame = requestAnimationFrame(draw);
  };

  /** The saucer takes hold of him. */
  const pull = (delay = 0) => {
    if (run || grab) return;
    run = { steps: PULL, start: performance.now() + delay };
    gestures.spin(4, delay);
    move();
  };

  // Drag the saucer and he follows it about; a press that goes nowhere is a poke.
  saucer.addEventListener('pointerdown', (e) => {
    grab = { id: e.pointerId, fromX: e.clientX, fromY: e.clientY, x: craft.x, y: craft.y, baseX: craft.x, baseY: craft.y, moved: false };
    saucer.setPointerCapture(e.pointerId);
    run = null;
    move();
  });
  saucer.addEventListener('pointermove', (e) => {
    if (grab?.id !== e.pointerId) return;
    const dx = e.clientX - grab.fromX;
    const dy = e.clientY - grab.fromY;
    grab.moved ||= Math.hypot(dx, dy) > 4;
    grab.x = clamp(grab.baseX + dx, -90, 40);
    grab.y = clamp(grab.baseY + dy, -10, 34);
  });
  const release = (e) => {
    if (grab?.id !== e.pointerId) return;
    const poked = !grab.moved && e.type === 'pointerup';
    grab = null;
    if (poked) poke();
    gestures.spin(2);
    move();
  };
  saucer.addEventListener('pointerup', release);
  saucer.addEventListener('pointercancel', release);

  let sloshed = null; // the held "braced to swallow" pose
  let timer = 0;
  let awakeUntil = 0;

  const gestures = {
    pull,
    /** The ports travel round the saucer. */
    spin: (turns = 1, delay = 0) =>
      play(part('.ufo-lights'), [{ strokeDashoffset: 0 }, { strokeDashoffset: -LIGHT_STEP * turns }], { duration: 600 * turns, delay, easing: 'ease-in-out' }),
    ripple: () => play(goo, scales([1, 1], [1.012, 0.975, -1.2], [0.995, 1.012, 0.8], [1, 1]), { duration: 800, easing: 'ease-in-out' }),
    drip: () =>
      play(
        shown('.goo-drop'),
        [
          { transform: 'translateY(-8px) scale(0.4)', opacity: 0 },
          { transform: 'translateY(0) scale(1)', opacity: 1, offset: 0.3 },
          { transform: 'translateY(20px) scale(0.8, 1.25)', opacity: 0 },
        ],
        { duration: 850, easing: 'cubic-bezier(0.5, 0, 1, 0.7)' },
      ),
  };

  /** A line of light runs through the goo: "I have read this". */
  const scanOnce = () => {
    const line = shown('.scanline');
    play(line, [{ transform: 'translateY(-36px)', opacity: 1 }, { transform: `translateY(${line?.parentNode.offsetHeight ?? 0}px)`, opacity: 1 }], { duration: 750, easing: 'ease-in' });
  };

  const poke = () => {
    pull();
    scanOnce();
  };

  const schedule = () => {
    timer = setTimeout(() => {
      timer = 0;
      if (performance.now() > awakeUntil) return; // nobody there: draw nothing until woken
      if (!document.hidden && !hero.matches('.scanning, .stuck, .excited')) gestures[RESTING[Math.floor(Math.random() * RESTING.length)]]();
      schedule();
    }, 3500 + Math.random() * 3000);
  };

  /** The goo springs back up after a change. */
  const surge = () => {
    sloshed?.cancel();
    sloshed = null;
    play(goo, scales([1.04, 0.8, -5], [0.97, 1.08, 2.5], [1.012, 0.97, -1], [1, 1]), { duration: 680, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
    pull(200);
  };

  return {
    surge,
    scanOnce,

    /** The saucer loses him: everything stops where it is and CSS shows him slumped. */
    drop() {
      cancelAnimationFrame(frame);
      frame = 0;
      run = grab = null;
      hunting = lifted = false;
      saucer.style.transform = mascot.style.transform = goo.style.transform = '';
    },

    /** While the tabs are read the saucer hunts to and fro. */
    hunt(on) {
      if (hunting === on) return;
      hunting = on;
      move();
    },

    /** The saucer flies in and takes hold of him. Nothing fades or squashes the pool: that read as the popup flickering. */
    arrive() {
      craft.x = hold.x = FLY_IN[0][1];
      run = { steps: FLY_IN, start: performance.now(), then: (now) => ({ steps: PULL, start: now }) };
      move();
    },

    /** Brace to swallow, and hold it until surge(). */
    slosh() {
      sloshed = play(goo, scales([1, 1], [1.025, 0.9, -3]), { duration: 380, delay: 200, fill: 'forwards', easing: 'cubic-bezier(0.5, 0, 0.7, 1)' });
    },

    poke,

    /** Someone is here: gesture now and then for a while. */
    wake() {
      awakeUntil = performance.now() + AWAKE_FOR;
      if (!timer) schedule();
    },

    /** Light the saucer in the colour of the group being pointed at; null to stop. */
    point(color) {
      hero.classList.toggle('peek', !!color);
      if (color) hero.style.setProperty('--tint', color);
    },

    /** Over the main button the saucer climbs, and he reaches up after it. */
    excite(on) {
      hero.classList.toggle('excited', on);
      lifted = on;
      move();
    },

    /**
     * Droplets leave each source ({ rect, color }) and land in the goo. Resolves when they have arrived, or shortly
     * after at the latest, so a hidden page can never leave the caller waiting.
     */
    absorb(sources) {
      if (still() || !sources.length) return Promise.resolve();
      const box = goo.getBoundingClientRect();
      const tx = box.x + box.width / 2;
      const ty = box.y + box.height * 0.62;
      const at = (x, y, scale) => ({ transform: `translate(${x}px, ${y}px) scale(${scale})` });
      const flights = sources.slice(0, 6).flatMap(({ rect, color }, i) =>
        [-1, 0, 1].map((k) => {
          const drop = document.createElement('i');
          drop.className = 'droplet';
          drop.style.background = color;
          document.body.append(drop);
          const sx = rect.x + rect.width / 2 + k * 12;
          const sy = rect.y + rect.height / 2;
          const flight = drop.animate(
            [at(sx, sy, 0.4), { ...at((sx + tx) / 2 + k * 30, Math.min(sy, ty) - 30 - k * 8, 1.1), offset: 0.5 }, at(tx, ty, 0.35)],
            { duration: 460, delay: i * 55 + (k + 1) * 35, easing: 'cubic-bezier(0.45, 0.05, 0.7, 1)', fill: 'both' },
          );
          return flight.finished.catch(() => {}).then(() => drop.remove());
        }),
      );
      return Promise.race([Promise.all(flights), new Promise((done) => setTimeout(done, 1500))]);
    },
  };
}
