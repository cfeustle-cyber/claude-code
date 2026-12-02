// Orbit Hopper: circle a planet, tap to launch, and hop to the next planet
// before the one you are on collapses.
(() => {
  'use strict';

  // The game world is a fixed 400 x 700 column, scaled to fit the screen.
  const W = 400;
  let H = 700; // grows with tall screens (600-900) so phones fill edge to edge
  const ORBIT_SPEED = 170;   // units per second while orbiting
  const LAUNCH_SPEED = 360;  // units per second while flying
  const MAX_FLIGHT = 2.6;    // seconds in open space before you are lost
  const BEST_KEY = 'orbit-hopper-best';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  let scale = 1;
  let offX = 0;
  let offY = 0;
  let dpr = 1;

  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- Audio (created on the first tap, as browsers require) ----------
  let audio = null;
  function ensureAudio() {
    try {
      if (!audio) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) audio = new AC();
      } else if (audio.state === 'suspended') {
        audio.resume();
      }
    } catch (e) {
      audio = null;
    }
  }
  function tone(freq, dur, type, vol, slideTo) {
    if (!audio) return;
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    gain.gain.setValueAtTime(vol || 0.06, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  // ---------- Persistent best score ----------
  function loadBest() {
    try {
      return parseInt(localStorage.getItem(BEST_KEY), 10) || 0;
    } catch (e) {
      return 0;
    }
  }
  function saveBest(v) {
    try {
      localStorage.setItem(BEST_KEY, String(v));
    } catch (e) {
      /* storage unavailable: keep it for this visit only */
    }
  }

  // ---------- Background starfield ----------
  const skyStars = [];
  for (let i = 0; i < 140; i++) {
    skyStars.push({ x: rand(0, W), y: rand(0, 900), depth: rand(0.15, 1), size: rand(0.5, 1.7), tw: rand(0, Math.PI * 2) });
  }

  // ---------- Game state ----------
  let state = 'title'; // 'title' | 'play' | 'over'
  let time = 0;
  let overAt = 0;
  let camY = 0;
  let score = 0;
  let hops = 0;
  let best = loadBest();
  let newBest = false;
  let deathMsg = '';
  let planets = [];
  let pickups = [];
  let particles = [];
  let trail = [];
  let planetCount = 0;
  let shake = 0;
  const player = { mode: 'orbit', planet: null, from: null, angle: 0, dir: 1, x: 0, y: 0, vx: 0, vy: 0, flight: 0 };

  function timerFor(n) {
    return Math.max(1.8, 4.2 - n * 0.06);
  }

  function makePlanet(x, y) {
    const r = rand(15, 27);
    const p = {
      x, y, baseX: x, r,
      orbitR: r + rand(22, 33),
      hue: Math.floor(rand(0, 360)),
      amp: 0, w: 0, phase: 0,
      visited: false, timerOn: false, timeLeft: 0, timeMax: 1,
      dead: false, ringTilt: rand(-0.5, 0.5), hasRing: Math.random() < 0.3,
    };
    planetCount++;
    // After the first few hops, some planets drift from side to side.
    if (planetCount > 8 && Math.random() < Math.min(0.6, (planetCount - 8) * 0.05)) {
      p.amp = rand(28, 70);
      p.w = rand(0.6, 1.2);
      p.phase = rand(0, Math.PI * 2);
      p.baseX = clamp(x, 60 + p.amp, W - 60 - p.amp);
      p.x = p.baseX + Math.sin(time * p.w + p.phase) * p.amp;
    }
    planets.push(p);
    return p;
  }

  function addNextPlanet() {
    const last = planets[planets.length - 1];
    const y = last.y - rand(150, 225);
    const x = clamp(last.baseX + rand(-170, 170), 70, W - 70);
    const p = makePlanet(x, y);
    // Bonus stars float between planets.
    if (Math.random() < 0.6) {
      pickups.push({ x: clamp((last.baseX + p.baseX) / 2 + rand(-45, 45), 30, W - 30), y: (last.y + p.y) / 2 + rand(-20, 20), spin: rand(0, 6), taken: false });
    }
  }

  function ensurePlanets() {
    const ref = player.planet ? player.planet.y : planets[0].y;
    while (planets[planets.length - 1].y > ref - 950) addNextPlanet();
  }

  function reset(play) {
    planets = [];
    pickups = [];
    particles = [];
    trail = [];
    planetCount = 0;
    score = 0;
    hops = 0;
    newBest = false;
    shake = 0;
    const first = makePlanet(W / 2, H * 0.72);
    first.r = 26;
    first.orbitR = 64;
    first.hue = 210;
    first.visited = true;
    player.mode = 'orbit';
    player.planet = first;
    player.from = null;
    player.angle = -Math.PI / 2;
    player.dir = 1;
    player.flight = 0;
    camY = first.y - H * 0.7;
    ensurePlanets();
    state = 'title';
    if (play) start();
  }

  function start() {
    state = 'play';
    const p = player.planet;
    p.timerOn = true;
    p.timeMax = p.timeLeft = 4.5;
  }

  function burst(x, y, hue, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2);
      const s = rand(speed * 0.3, speed);
      particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.4, 0.9), max: 0.9, hue, size: rand(1.5, 3.5) });
    }
  }

  function launch() {
    const a = player.angle;
    const d = player.dir;
    player.vx = d * -Math.sin(a) * LAUNCH_SPEED;
    player.vy = d * Math.cos(a) * LAUNCH_SPEED;
    player.from = player.planet;
    player.planet = null;
    player.mode = 'fly';
    player.flight = 0;
    tone(520, 0.12, 'triangle', 0.05, 880);
  }

  function capture(p) {
    const rx = player.x - p.x;
    const ry = player.y - p.y;
    // Keep circling in the direction you arrived.
    player.dir = rx * player.vy - ry * player.vx >= 0 ? 1 : -1;
    player.angle = Math.atan2(ry, rx);
    player.mode = 'orbit';
    player.planet = p;
    if (!p.visited) {
      p.visited = true;
      hops++;
      score++;
      p.timerOn = true;
      p.timeMax = p.timeLeft = timerFor(hops);
      burst(player.x, player.y, p.hue, 18, 140);
      tone(660 + Math.min(hops, 30) * 12, 0.15, 'sine', 0.06, 990 + Math.min(hops, 30) * 12);
    } else {
      tone(440, 0.08, 'sine', 0.04);
    }
    ensurePlanets();
  }

  function collapse(p) {
    p.dead = true;
    burst(p.x, p.y, p.hue, 34, 200);
    shake = Math.max(shake, 6);
    tone(180, 0.35, 'sawtooth', 0.04, 60);
    if (player.mode === 'orbit' && player.planet === p) die('Your planet collapsed');
  }

  function die(msg) {
    if (state !== 'play') return;
    state = 'over';
    overAt = time;
    deathMsg = msg;
    burst(player.x, player.y, 40, 40, 220);
    shake = 10;
    tone(300, 0.6, 'square', 0.04, 70);
    if (score > best) {
      best = score;
      newBest = true;
      saveBest(best);
    }
  }

  function press() {
    ensureAudio();
    if (state === 'title') {
      start();
      return;
    }
    if (state === 'over') {
      if (time - overAt > 0.6) reset(true);
      return;
    }
    if (player.mode === 'orbit') launch();
  }

  // ---------- Update ----------
  function update(dt) {
    time += dt;
    shake = Math.max(0, shake - dt * 30);

    for (const p of planets) {
      if (p.amp) p.x = p.baseX + Math.sin(time * p.w + p.phase) * p.amp;
      if (p.timerOn && state === 'play' && !p.dead) {
        p.timeLeft -= dt;
        if (p.timeLeft <= 0) collapse(p);
      }
    }

    if (state !== 'over') {
      if (player.mode === 'orbit') {
        const p = player.planet;
        player.angle += (player.dir * ORBIT_SPEED / p.orbitR) * dt;
        player.x = p.x + Math.cos(player.angle) * p.orbitR;
        player.y = p.y + Math.sin(player.angle) * p.orbitR;
      } else {
        player.x += player.vx * dt;
        player.y += player.vy * dt;
        player.flight += dt;
        for (const p of planets) {
          if (p.dead || (p === player.from && player.flight < 0.3)) continue;
          if (Math.hypot(player.x - p.x, player.y - p.y) < p.orbitR + 4) {
            capture(p);
            break;
          }
        }
        if (player.mode === 'fly') {
          const lost = player.x < -30 || player.x > W + 30 || player.y > camY + H + 40 || player.y < camY - 60 || player.flight > MAX_FLIGHT;
          if (lost) die('Lost in space');
        }
      }

      for (const s of pickups) {
        if (!s.taken && Math.hypot(player.x - s.x, player.y - s.y) < 17) {
          s.taken = true;
          score += 2;
          burst(s.x, s.y, 48, 14, 120);
          tone(1200, 0.1, 'triangle', 0.05, 1600);
        }
      }

      trail.push({ x: player.x, y: player.y });
      if (trail.length > 26) trail.shift();
    }

    planets = planets.filter((p) => !p.dead && (p === player.planet || p.y < camY + H + 160));
    pickups = pickups.filter((s) => !s.taken && s.y < camY + H + 60);

    for (const pt of particles) {
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.97;
      pt.vy *= 0.97;
      pt.life -= dt;
    }
    particles = particles.filter((pt) => pt.life > 0);

    if (player.mode === 'orbit' && player.planet) {
      const target = player.planet.y - H * 0.7;
      camY += (target - camY) * Math.min(1, dt * 3);
    }
  }

  // ---------- Drawing ----------
  function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0b0f2b');
    g.addColorStop(1, '#05060f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (const s of skyStars) {
      let y = (s.y - camY * s.depth * 0.35) % H;
      if (y < 0) y += H;
      const a = 0.35 + 0.35 * Math.sin(time * 2 + s.tw);
      ctx.fillStyle = `rgba(255,255,255,${(a * s.depth).toFixed(3)})`;
      ctx.fillRect(s.x, y, s.size, s.size);
    }
  }

  function drawPlanet(p) {
    const x = p.x;
    const y = p.y - camY;
    if (y < -120 || y > H + 120) return;

    // Orbit path
    ctx.save();
    ctx.setLineDash([4, 7]);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, p.orbitR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Collapse timer
    let jitter = 0;
    if (p.timerOn) {
      const f = clamp(p.timeLeft / p.timeMax, 0, 1);
      ctx.strokeStyle = `hsl(${Math.round(120 * f)}, 90%, 58%)`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, p.orbitR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f);
      ctx.stroke();
      if (f < 0.35) jitter = (0.35 - f) * 6;
    }

    const jx = x + (jitter ? rand(-jitter, jitter) : 0);
    const jy = y + (jitter ? rand(-jitter, jitter) : 0);

    // Glow
    const glow = ctx.createRadialGradient(jx, jy, p.r * 0.6, jx, jy, p.r * 2.1);
    glow.addColorStop(0, `hsla(${p.hue}, 90%, 60%, 0.35)`);
    glow.addColorStop(1, `hsla(${p.hue}, 90%, 60%, 0)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(jx, jy, p.r * 2.1, 0, Math.PI * 2);
    ctx.fill();

    // Body
    const body = ctx.createRadialGradient(jx - p.r * 0.4, jy - p.r * 0.4, p.r * 0.1, jx, jy, p.r);
    body.addColorStop(0, `hsl(${p.hue}, 80%, 74%)`);
    body.addColorStop(1, `hsl(${p.hue}, 65%, 30%)`);
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(jx, jy, p.r, 0, Math.PI * 2);
    ctx.fill();

    if (p.hasRing) {
      ctx.save();
      ctx.translate(jx, jy);
      ctx.rotate(p.ringTilt);
      ctx.strokeStyle = `hsla(${(p.hue + 40) % 360}, 80%, 80%, 0.7)`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.r * 1.6, p.r * 0.45, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawPickup(s) {
    const x = s.x;
    const y = s.y - camY;
    const r = 8 + Math.sin(time * 4 + s.spin) * 1.2;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(time * 1.5 + s.spin);
    ctx.fillStyle = '#ffe08a';
    ctx.shadowColor = '#ffd25a';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const rr = i % 2 === 0 ? r : r * 0.42;
      const a = (i / 8) * Math.PI * 2;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawPlayer() {
    for (let i = 1; i < trail.length; i++) {
      const a = i / trail.length;
      ctx.strokeStyle = `rgba(150, 220, 255, ${(a * 0.6).toFixed(3)})`;
      ctx.lineWidth = a * 5;
      ctx.beginPath();
      ctx.moveTo(trail[i - 1].x, trail[i - 1].y - camY);
      ctx.lineTo(trail[i].x, trail[i].y - camY);
      ctx.stroke();
    }
    if (state === 'over') return;
    ctx.save();
    ctx.fillStyle = '#e8f7ff';
    ctx.shadowColor = '#7fd4ff';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(player.x, player.y - camY, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawParticles() {
    for (const pt of particles) {
      const a = clamp(pt.life / pt.max, 0, 1);
      ctx.fillStyle = `hsla(${pt.hue}, 90%, 65%, ${a.toFixed(3)})`;
      ctx.fillRect(pt.x - pt.size / 2, pt.y - camY - pt.size / 2, pt.size, pt.size);
    }
  }

  function text(str, x, y, size, color, weight) {
    ctx.font = `${weight || 600} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.fillStyle = color || '#fff';
    ctx.fillText(str, x, y);
  }

  function drawHud() {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    text(String(score), 18, 16, 34, '#ffffff', 800);
    ctx.textAlign = 'right';
    text(`BEST ${best}`, W - 18, 22, 15, 'rgba(255,255,255,0.7)', 700);
  }

  function drawOverlay(lines) {
    ctx.fillStyle = 'rgba(3, 4, 14, 0.62)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const l of lines) text(l.t, W / 2, l.y, l.s, l.c, l.w);
  }

  function draw() {
    const cw = canvas.width;
    const ch = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#05060f';
    ctx.fillRect(0, 0, cw, ch);

    const sx = shake ? rand(-shake, shake) : 0;
    const sy = shake ? rand(-shake, shake) : 0;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, (offX + sx) * dpr, (offY + sy) * dpr);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();

    drawBackground();
    for (const s of pickups) drawPickup(s);
    for (const p of planets) drawPlanet(p);
    drawPlayer();
    drawParticles();

    if (state === 'play') drawHud();
    const mid = (H - 700) / 2; // keeps the menus centred on any screen height
    if (state === 'title') {
      const pulse = 0.55 + 0.45 * Math.sin(time * 3);
      drawOverlay([
        { t: 'ORBIT HOPPER', y: mid + 210, s: 44, c: '#ffffff', w: 800 },
        { t: 'Tap or press Space to launch.', y: mid + 290, s: 18, c: '#cfe3ff' },
        { t: 'Reach a new planet before', y: mid + 330, s: 18, c: '#cfe3ff' },
        { t: 'its timer runs out.', y: mid + 356, s: 18, c: '#cfe3ff' },
        { t: '✦ Stars are worth 2 points.', y: mid + 400, s: 18, c: '#ffe08a' },
        { t: best ? `Best: ${best}` : '', y: mid + 450, s: 16, c: 'rgba(255,255,255,0.7)' },
        { t: 'TAP TO START', y: mid + 530, s: 22, c: `rgba(255,255,255,${pulse.toFixed(3)})`, w: 800 },
      ]);
    }
    if (state === 'over') {
      const ready = time - overAt > 0.6;
      drawOverlay([
        { t: deathMsg.toUpperCase(), y: mid + 230, s: 28, c: '#ffb3a1', w: 800 },
        { t: String(score), y: mid + 315, s: 72, c: '#ffffff', w: 800 },
        { t: newBest ? 'NEW BEST!' : `Best: ${best}`, y: mid + 380, s: 20, c: newBest ? '#ffe08a' : 'rgba(255,255,255,0.75)', w: 700 },
        { t: ready ? 'TAP TO TRY AGAIN' : '', y: mid + 500, s: 22, c: '#ffffff', w: 800 },
      ]);
    }
    ctx.restore();
  }

  // ---------- Setup ----------
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = window.innerWidth;
    const ch = window.innerHeight;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    H = clamp((W * ch) / cw, 600, 900);
    scale = Math.min(cw / W, ch / H);
    offX = (cw - W * scale) / 2;
    offY = (ch - H * scale) / 2;
  }

  window.addEventListener('resize', resize);
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    press();
  });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowUp') {
      e.preventDefault();
      if (!e.repeat) press();
    }
  });

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.033, (now - last) / 1000);
    last = now;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  // A read-only hook for automated play-testing, only when the URL ends in #test.
  if (location.hash === '#test') {
    window.__orbit = { get state() { return state; }, get score() { return score; }, get hops() { return hops; }, player, get planets() { return planets; }, press };
  }

  resize();
  reset(false);
  requestAnimationFrame(frame);
})();
