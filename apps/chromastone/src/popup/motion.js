// How the goo and Goop move. Nothing here loops: a gesture plays once and then nothing is drawn until the next
// one, and after a while with nobody touching the popup they stop altogether. (The only loops are in popup.css, while
// tabs load.) Big moves are transforms on whole layers, so the slime is never redrawn for them.

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Keyframes for [scaleX, scaleY, lean in degrees]. The lean is what keeps the wobble from looking mechanical. */
const scales = (...steps) => steps.map(([x, y, lean = 0]) => ({ transform: `scale(${x}, ${y}) skewX(${lean}deg)` }));

const AWAKE_FOR = 20000; // ms of gestures after the last sign of life
// What happens on its own, and how often: a name listed twice is twice as likely.
const RESTING = ['bob', 'bob', 'spin', 'spin', 'drip', 'drip', 'ripple'];

export function createGoopMotion(hero) {
  const part = (selector) => hero.querySelector(selector);
  /** The goo has one drawing per layout; this is the one on screen. */
  const shown = (selector) => [...hero.querySelectorAll(selector)].find((el) => el.offsetParent !== null);
  const play = (el, frames, options) => (el && !still() ? el.animate(frames, options) : null);
  const goo = part('.goo-wrap');
  const mascot = part('.mascot');
  /** His body, which his projector draws upwards. */
  const slime = () => part('#slime');
  let sloshed = null; // the held "braced to swallow" pose
  let timer = 0;
  let awakeUntil = 0;

  const gestures = {
    bob: () => {
      const timing = { duration: 1100, easing: 'ease-in-out' };
      play(mascot, [{ transform: 'none' }, { transform: 'translateY(-4px) rotate(-3deg)' }, { transform: 'translateY(-2px) rotate(2.5deg)' }, { transform: 'none' }], timing);
      // on the same clock, his slime stretches up towards the projector
      play(slime(), [{ transform: 'none' }, { transform: 'scale(0.96, 1.07)' }, { transform: 'scale(1.02, 0.98)' }, { transform: 'none' }], timing);
    },
    /** The projector's three lights run left to right. */
    spin: (turns = 1) =>
      hero.querySelectorAll('#projector-lights path').forEach((light, i) =>
        play(light, [{ opacity: 1 }, { opacity: 0.15 }, { opacity: 1 }], { duration: 420, delay: i * 120, iterations: turns }),
      ),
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

  /** The projector beams down and a line of light runs through the goo: "I have read this". */
  const scanOnce = () => {
    play(part('.beam'), [{ opacity: 0, transform: 'rotate(16deg)' }, { opacity: 0.9, offset: 0.25 }, { opacity: 0.9, offset: 0.75 }, { opacity: 0, transform: 'rotate(-16deg)' }], {
      duration: 800,
      easing: 'ease-in-out',
    });
    const line = shown('.scanline');
    play(line, [{ transform: 'translateY(-36px)', opacity: 1 }, { transform: `translateY(${line?.parentNode.offsetHeight ?? 0}px)`, opacity: 1 }], { duration: 750, easing: 'ease-in' });
    hero.querySelectorAll('.ring').forEach((ring, i) =>
      play(ring, [{ transform: 'translateY(0) scale(0.2)', opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: 'translateY(96px) scale(1)', opacity: 0 }], { duration: 620, delay: i * 130, easing: 'ease-in' }),
    );
    gestures.spin(2);
  };

  const schedule = () => {
    timer = setTimeout(() => {
      timer = 0;
      if (performance.now() > awakeUntil) return; // nobody there: draw nothing until woken
      if (!document.hidden && !hero.matches('.scanning, .stuck, .excited')) gestures[RESTING[Math.floor(Math.random() * RESTING.length)]]();
      schedule();
    }, 2500 + Math.random() * 3000);
  };

  /** The goo springs back up after a change. */
  const surge = () => {
    sloshed?.cancel();
    sloshed = null;
    play(goo, scales([1.04, 0.8, -5], [0.97, 1.08, 2.5], [1.012, 0.97, -1], [1, 1]), { duration: 680, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
    gestures.bob();
    gestures.spin(3);
  };

  return {
    surge,
    scanOnce,

    /** The entrance: the goo pours up and Goop flies in over it. */
    rise() {
      play(goo, scales([1.08, 0.36, -9], [0.96, 1.12, 3.5], [1.015, 0.96, -1.5], [1, 1]), { duration: 640, easing: 'ease-out' });
      play(mascot, [{ transform: 'translate(150px, -8px) rotate(18deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520, easing: 'cubic-bezier(0.2, 1.3, 0.4, 1)' });
      // and as he arrives, his slime drops and settles
      play(slime(), [{ transform: 'scale(0.9, 1.12)' }, { transform: 'scale(1.08, 0.9)', offset: 0.6 }, { transform: 'none' }], { duration: 460, delay: 400, easing: 'ease-out' });
    },

    /** Brace to swallow, and hold it until surge(). */
    slosh() {
      sloshed = play(goo, scales([1, 1], [1.025, 0.9, -3]), { duration: 380, delay: 200, fill: 'forwards', easing: 'cubic-bezier(0.5, 0, 0.7, 1)' });
    },

    poke() {
      gestures.bob();
      scanOnce();
    },

    /** Someone is here: gesture now and then for a while. */
    wake() {
      awakeUntil = performance.now() + AWAKE_FOR;
      if (!timer) schedule();
    },

    /** Light the projector in the colour of the group being pointed at; null to stop. */
    point(color) {
      hero.classList.toggle('peek', !!color);
      if (color) hero.style.setProperty('--tint', color);
    },

    excite(on) {
      hero.classList.toggle('excited', on);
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
