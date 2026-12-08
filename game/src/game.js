"use strict";
/* Ember Cup FC — an original mini soccer match.
   Blue (you) attack right, Red (AI) attack left. Shape a move:
   pass to feet or into space, press to win it back, charge a rising shot. */
const cv = document.getElementById("game");
const ctx = cv.getContext("2d");
const W = 1280, H = 720;
const PITCH = { x: 90, y: 150, w: 1100, h: 500 };
const GOAL_H = 150;
const MATCH_SECONDS = 120; // shown as a 90-minute clock
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a, b, t) => a + (b - a) * t;

const DIFFS = [
  { name: "Casual", aiSpeed: 178, aiReact: 0.55, aiShot: 0.45, press: 0.35 },
  { name: "Club", aiSpeed: 205, aiReact: 0.38, aiShot: 0.62, press: 0.55 },
  { name: "Cup Final", aiSpeed: 232, aiReact: 0.24, aiShot: 0.8, press: 0.78 },
];

let state = "title"; // title | play | goal | fulltime | paused
let diff = 1;
let clock = 0, scoreB = 0, scoreR = 0, goalTimer = 0, lastScorer = "";
let shake = 0, flash = 0, crowdExcite = 0, muted = false, showHelp = true;
let shotCharge = -1, message = "", messageT = 0;
const keys = {};
const touchVec = { x: 0, y: 0 };
let touchPass = false, touchShoot = false, touchSprint = false;

const ball = { x: 640, y: 400, vx: 0, vy: 0, z: 0, vz: 0, owner: null, lastTouch: null };
let players = [];
let confetti = [];

function formation(team) {
  // 6v6: GK, 2 DF, 2 MF, 1 FW. team 0 = blue (left), 1 = red (right)
  const dir = team === 0 ? 1 : -1;
  const cx = PITCH.x + PITCH.w / 2;
  const spots = [
    { role: "GK", dx: -510, dy: 0 },
    { role: "DF", dx: -360, dy: -130 },
    { role: "DF", dx: -360, dy: 130 },
    { role: "MF", dx: -170, dy: -110 },
    { role: "MF", dx: -170, dy: 110 },
    { role: "FW", dx: -40, dy: 0 },
  ];
  return spots.map((s, i) => ({
    team, role: s.role, num: i + 1,
    homeX: cx + s.dx * dir, homeY: 400 + s.dy,
    x: cx + s.dx * dir, y: 400 + s.dy, vx: 0, vy: 0,
    face: dir, stamina: 1, kickCd: 0, aiT: Math.random() * 0.4,
    tx: cx + s.dx * dir, ty: 400 + s.dy, runPhase: Math.random() * 6,
  }));
}

function kickoff(conceded) {
  players = [...formation(0), ...formation(1)];
  ball.x = 640; ball.y = 400; ball.vx = 0; ball.vy = 0; ball.z = 0; ball.vz = 0;
  const fw = players.find(p => p.team === conceded && p.role === "FW");
  fw.x = 640 - (conceded === 0 ? 18 : -18); fw.y = 400;
  ball.owner = fw; ball.lastTouch = fw;
  shotCharge = -1;
}

function resetMatch() {
  clock = 0; scoreB = 0; scoreR = 0; confetti = [];
  kickoff(0);
  state = "play";
  say("Kick off! Blue attacks right →");
}

function say(text) { message = text; messageT = 3.2; }

/* ---------- audio: synthesized whistle, kick, crowd ---------- */
let AC = null;
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
  if (AC && AC.state === "suspended") AC.resume();
  return AC;
}
function tone(freq, dur, type, gain, slideTo) {
  if (muted) return;
  const ac = audio(); if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type || "sine"; o.frequency.value = freq;
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ac.currentTime + dur);
  g.gain.setValueAtTime(gain || 0.08, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
}
function noiseBurst(dur, gain, freq) {
  if (muted) return;
  const ac = audio(); if (!ac) return;
  const len = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = freq || 900;
  const g = ac.createGain(); g.gain.value = gain;
  src.connect(f).connect(g).connect(ac.destination); src.start();
}
const sfx = {
  kick: () => noiseBurst(0.09, 0.25, 220),
  pass: () => noiseBurst(0.06, 0.14, 340),
  whistle: (n) => { for (let i = 0; i < (n || 1); i++) setTimeout(() => tone(2350, 0.28, "square", 0.035, 2100), i * 340); },
  post: () => tone(620, 0.35, "triangle", 0.12, 590),
  crowd: () => { noiseBurst(1.6, 0.32, 1100); tone(523, 0.5, "triangle", 0.06); setTimeout(() => tone(784, 0.7, "triangle", 0.06), 180); },
  tackle: () => noiseBurst(0.12, 0.2, 160),
};

/* ---------- input ---------- */
addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
  keys[e.code] = true;
  audio();
  if (state === "title") {
    if (e.code === "Digit1") diff = 0;
    if (e.code === "Digit2") diff = 1;
    if (e.code === "Digit3") diff = 2;
    if (e.code === "Enter" || e.code === "Space") { resetMatch(); sfx.whistle(1); }
  } else if (state === "fulltime" && (e.code === "Enter" || e.code === "Space")) {
    state = "title";
  } else if (e.code === "KeyP" && (state === "play" || state === "paused")) {
    state = state === "play" ? "paused" : "play";
  }
  if (e.code === "KeyM") muted = !muted;
  if (e.code === "KeyH") showHelp = !showHelp;
});
addEventListener("keyup", (e) => { keys[e.code] = false; });
cv.addEventListener("pointerdown", () => {
  audio();
  if (state === "title") { resetMatch(); sfx.whistle(1); }
  else if (state === "fulltime") state = "title";
});

function bindButton(id, set) {
  const el = document.getElementById(id);
  const on = (e) => { e.preventDefault(); audio(); set(true); };
  const off = (e) => { e.preventDefault(); set(false); };
  el.addEventListener("pointerdown", on);
  el.addEventListener("pointerup", off);
  el.addEventListener("pointerleave", off);
  el.addEventListener("pointercancel", off);
}
bindButton("btnPass", v => { touchPass = v; });
bindButton("btnShoot", v => { touchShoot = v; });
bindButton("btnSprint", v => { touchSprint = v; });
const stick = document.getElementById("stick"), knob = document.getElementById("knob");
let stickId = null;
stick.addEventListener("pointerdown", (e) => { stickId = e.pointerId; stick.setPointerCapture(e.pointerId); moveStick(e); });
stick.addEventListener("pointermove", (e) => { if (e.pointerId === stickId) moveStick(e); });
const endStick = () => { stickId = null; touchVec.x = 0; touchVec.y = 0; knob.style.left = "39px"; knob.style.top = "39px"; };
stick.addEventListener("pointerup", endStick);
stick.addEventListener("pointercancel", endStick);
function moveStick(e) {
  const r = stick.getBoundingClientRect();
  let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
  let dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
  const m = Math.hypot(dx, dy);
  if (m > 1) { dx /= m; dy /= m; }
  touchVec.x = dx; touchVec.y = dy;
  knob.style.left = (39 + dx * 36) + "px";
  knob.style.top = (39 + dy * 36) + "px";
}

function inputVec() {
  let x = touchVec.x, y = touchVec.y;
  if (keys.ArrowLeft || keys.KeyA) x -= 1;
  if (keys.ArrowRight || keys.KeyD) x += 1;
  if (keys.ArrowUp || keys.KeyW) y -= 1;
  if (keys.ArrowDown || keys.KeyS) y += 1;
  const m = Math.hypot(x, y);
  if (m > 1) { x /= m; y /= m; }
  return { x, y };
}
const passHeld = () => !!(keys.KeyJ || keys.KeyX || touchPass);
const shootHeld = () => !!(keys.KeyK || keys.Space || touchShoot);
const sprintHeld = () => !!(keys.ShiftLeft || keys.ShiftRight || keys.KeyL || touchSprint);
let passWas = false, shootWas = false;

/* ---------- match logic ---------- */
function goalX(team) { return team === 0 ? PITCH.x + PITCH.w : PITCH.x; } // goal they attack
function controlled() {
  const blues = players.filter(p => p.team === 0 && p.role !== "GK");
  if (ball.owner && ball.owner.team === 0 && ball.owner.role !== "GK") return ball.owner;
  let best = blues[0], bd = 1e9;
  for (const p of blues) { const d = dist(p, ball); if (d < bd) { bd = d; best = p; } }
  return best;
}

function kickBall(p, tx, ty, power, lift) {
  const dx = tx - ball.x, dy = ty - ball.y;
  const d = Math.max(1, Math.hypot(dx, dy));
  ball.vx = dx / d * power; ball.vy = dy / d * power;
  ball.vz = lift || 0;
  ball.owner = null; ball.lastTouch = p;
  p.kickCd = 0.35;
}

function doPass(p) {
  const mates = players.filter(m => m.team === p.team && m !== p && m.role !== "GK");
  const iv = p.team === 0 ? inputVec() : { x: p.face, y: 0 };
  let best = mates[0], bs = -1e9;
  for (const m of mates) {
    const dx = m.x - p.x, dy = m.y - p.y, d = Math.hypot(dx, dy) || 1;
    const align = (dx / d) * iv.x + (dy / d) * iv.y;
    const forward = (m.x - p.x) * (p.team === 0 ? 1 : -1) / 400;
    const score = align * 2 + forward - d / 900;
    if (score > bs) { bs = score; best = m; }
  }
  const lead = 0.35;
  const tx = best.x + best.vx * lead, ty = best.y + best.vy * lead;
  const d = Math.hypot(tx - ball.x, ty - ball.y);
  kickBall(p, tx, ty, clamp(d * 2.6, 260, 640), 0);
  sfx.pass();
  say(p.team === 0 ? "Pass into space…" : "Red move it on");
}

function doShoot(p, power01) {
  const gx = goalX(p.team);
  const aimY = 400 + (p.team === 0 ? inputVec().y : (Math.random() - 0.5)) * (GOAL_H / 2 - 14);
  const power = lerp(430, 980, power01);
  const lift = power01 > 0.55 ? lerp(0, 330, (power01 - 0.55) / 0.45) : 0; // rising shot
  kickBall(p, gx, aimY, power, lift);
  sfx.kick();
  say(power01 > 0.75 ? "Struck with venom!" : "Shot away!");
}

function tackle(p) {
  sfx.tackle();
  if (ball.owner && ball.owner.team !== p.team && dist(p, ball.owner) < 46) {
    const victim = ball.owner;
    ball.owner = p; ball.lastTouch = p;
    victim.kickCd = 0.8; p.kickCd = 0.25;
    say(p.team === 0 ? "Won it back — press pays off!" : "Red nick it away");
    crowdExcite = Math.min(1, crowdExcite + 0.35);
  } else {
    p.kickCd = 0.45; // lunged and missed: brief recovery
  }
}

function movePlayer(p, tx, ty, speed, dt) {
  const dx = tx - p.x, dy = ty - p.y;
  const d = Math.hypot(dx, dy);
  if (d < 4) { p.vx *= 0.7; p.vy *= 0.7; return; }
  const sp = Math.min(speed, d / Math.max(dt, 0.001));
  p.vx = dx / d * sp; p.vy = dy / d * sp;
  p.x += p.vx * dt; p.y += p.vy * dt;
  if (Math.abs(p.vx) > 12) p.face = Math.sign(p.vx);
  p.runPhase += dt * sp / 14;
}

function aiThink(p, dt) {
  const D = DIFFS[diff];
  p.aiT -= dt;
  const own = ball.owner && ball.owner.team === p.team;
  const has = ball.owner === p;
  if (p.aiT <= 0) {
    p.aiT = D.aiReact * (0.7 + Math.random() * 0.6);
    if (has) {
      const gx = goalX(p.team);
      const dGoal = Math.abs(gx - p.x);
      const pressured = players.some(q => q.team !== p.team && dist(q, p) < 90);
      if (dGoal < 330 && Math.random() < D.aiShot + 0.25) { doShoot(p, 0.45 + Math.random() * 0.45); return; }
      if (pressured && Math.random() < 0.75) { doPass(p); return; }
      p.tx = gx; p.ty = 400 + (Math.random() - 0.5) * 220;
    } else if (own) {
      // support run: hold shape, drift toward play
      p.tx = p.homeX + (ball.x - 640) * 0.35;
      p.ty = p.homeY + (ball.y - 400) * 0.25;
    } else {
      // pressing: nearest two chase, others hold shape goal-side
      const mates = players.filter(m => m.team === p.team && m.role !== "GK")
        .sort((a, b) => dist(a, ball) - dist(b, ball));
      const rank = mates.indexOf(p);
      if (rank === 0 || (rank === 1 && Math.random() < D.press)) {
        p.tx = ball.x; p.ty = ball.y;
        if (ball.owner && ball.owner.team !== p.team && dist(p, ball.owner) < 42 && p.kickCd <= 0) tackle(p);
      } else {
        p.tx = p.homeX + (ball.x - 640) * 0.3;
        p.ty = p.homeY + (ball.y - 400) * 0.3;
      }
    }
    if (p.role === "GK") {
      const gx = p.team === 0 ? PITCH.x + 26 : PITCH.x + PITCH.w - 26;
      p.tx = gx + clamp((ball.x - gx) * 0.06, -8, 34) * (p.team === 0 ? 1 : -1);
      p.ty = clamp(400 + (ball.y - 400) * 0.62, 400 - GOAL_H / 2 + 12, 400 + GOAL_H / 2 - 12);
    }
  }
  const speed = (p.role === "GK" ? 250 : D.aiSpeed) * (0.72 + p.stamina * 0.38);
  movePlayer(p, p.tx, p.ty, speed, dt);
  if (has) dribble(p, dt);
}

function dribble(p, dt) {
  ball.x = p.x + p.face * 20;
  ball.y = p.y + 8;
  ball.vx = p.vx; ball.vy = p.vy; ball.z = 0; ball.vz = 0;
}

function update(dt) {
  if (messageT > 0) messageT -= dt;
  crowdExcite = Math.max(0, crowdExcite - dt * 0.25);
  shake = Math.max(0, shake - dt * 26);
  flash = Math.max(0, flash - dt * 2.2);
  for (const c of confetti) { c.x += c.vx * dt; c.y += c.vy * dt; c.vy += 260 * dt; c.rot += c.vr * dt; }
  confetti = confetti.filter(c => c.y < H + 20);
  if (state === "goal") {
    goalTimer -= dt;
    if (goalTimer <= 0) { kickoff(lastScorer === "blue" ? 1 : 0); state = "play"; }
    return;
  }
  if (state !== "play") return;

  clock += dt;
  if (clock >= MATCH_SECONDS) {
    state = "fulltime"; sfx.whistle(3); crowdExcite = 1;
    say("Full time!");
    return;
  }

  const me = controlled();
  const iv = inputVec();
  const sprinting = sprintHeld() && me.stamina > 0.05 && (iv.x || iv.y);
  if (sprinting) me.stamina = Math.max(0, me.stamina - dt * 0.34);
  else me.stamina = Math.min(1, me.stamina + dt * 0.09);
  const mySpeed = (sprinting ? 322 : 228) * (0.74 + me.stamina * 0.36);
  if (iv.x || iv.y) {
    me.vx = iv.x * mySpeed; me.vy = iv.y * mySpeed;
    me.x += me.vx * dt; me.y += me.vy * dt;
    if (Math.abs(iv.x) > 0.15) me.face = Math.sign(iv.x);
    me.runPhase += dt * mySpeed / 14;
  } else { me.vx *= 0.7; me.vy *= 0.7; }
  if (ball.owner === me) dribble(me, dt);

  const passNow = passHeld(), shootNow = shootHeld();
  if (ball.owner === me) {
    if (passNow && !passWas) doPass(me);
    if (shootNow && !shootWas) shotCharge = 0;
    if (shotCharge >= 0 && shootNow) shotCharge = Math.min(1, shotCharge + dt * 1.7);
    if (shotCharge >= 0 && !shootNow) { doShoot(me, shotCharge); shotCharge = -1; }
  } else {
    shotCharge = -1;
    if ((shootNow && !shootWas) || (passNow && !passWas)) {
      if (me.kickCd <= 0) tackle(me);
    }
  }
  passWas = passNow; shootWas = shootNow;

  for (const p of players) {
    p.kickCd = Math.max(0, p.kickCd - dt);
    if (p !== me) aiThink(p, dt);
    if (p.team === 0 && p !== me && p.role !== "GK") {
      // blue team-mates: support runs so passing lanes open
      p.tx = p.homeX + (ball.x - 640) * 0.42;
      p.ty = p.homeY + (ball.y - 400) * 0.3;
      movePlayer(p, p.tx, p.ty, 196 * (0.74 + p.stamina * 0.36), dt);
      if (ball.owner === p) {
        dribble(p, dt);
        p.aiT -= dt;
        if (p.aiT <= 0) { p.aiT = 0.9; if (Math.abs(goalX(0) - p.x) < 300) doShoot(p, 0.55); else doPass(p); }
      }
    }
    p.x = clamp(p.x, PITCH.x - 26, PITCH.x + PITCH.w + 26);
    p.y = clamp(p.y, PITCH.y - 14, PITCH.y + PITCH.h + 14);
    if (!(p.team === 1 || p === me)) p.stamina = Math.min(1, p.stamina + dt * 0.05);
    else if (Math.hypot(p.vx, p.vy) > 215) p.stamina = Math.max(0.25, p.stamina - dt * 0.1);
    else p.stamina = Math.min(1, p.stamina + dt * 0.05);
  }

  // loose ball physics
  if (!ball.owner) {
    ball.x += ball.vx * dt; ball.y += ball.vy * dt;
    ball.z += ball.vz * dt; ball.vz -= 900 * dt;
    if (ball.z < 0) { ball.z = 0; ball.vz = Math.abs(ball.vz) > 90 ? -ball.vz * 0.42 : 0; }
    const drag = ball.z > 2 ? 0.995 : Math.pow(0.32, dt);
    ball.vx *= drag; ball.vy *= drag;
    // pickups / interceptions / GK saves
    for (const p of players) {
      if (p.kickCd > 0) continue;
      const reach = p.role === "GK" ? 40 : 26;
      if (dist(p, ball) < reach && ball.z < (p.role === "GK" ? 64 : 26)) {
        const speed = Math.hypot(ball.vx, ball.vy);
        if (p.role === "GK" && speed > 380) {
          ball.vx = -ball.vx * 0.45 + (Math.random() - 0.5) * 160;
          ball.vy = (ball.y - 400) * 3.2;
          ball.vz = 120; p.kickCd = 0.5;
          say("Saved! The keeper parries it");
          crowdExcite = Math.min(1, crowdExcite + 0.5); sfx.crowd();
        } else {
          ball.owner = p; ball.lastTouch = p; ball.vx = 0; ball.vy = 0; ball.z = 0;
          if (p.role === "GK") { p.kickCd = 0.6; setTimeout(() => { if (ball.owner === p && state === "play") doPass(p); }, 650); }
        }
        break;
      }
    }
  }

  // goals, posts, boundaries
  const inMouth = Math.abs(ball.y - 400) < GOAL_H / 2;
  if (ball.x < PITCH.x - 6 || ball.x > PITCH.x + PITCH.w + 6) {
    if (inMouth && ball.z < 70) { goal(ball.x > 640 ? "blue" : "red"); return; }
    if (inMouth && ball.z >= 70) say("Over the bar!");
    // goal kick / corner simplified: restart with nearest GK or FW
    const defending = ball.x > 640 ? 1 : 0;
    const taker = players.find(p => p.team === defending && p.role === "GK");
    ball.x = taker.x + (defending === 0 ? 40 : -40); ball.y = 400;
    ball.vx = 0; ball.vy = 0; ball.z = 0; ball.owner = taker;
    say("Goal kick");
  }
  if (ball.y < PITCH.y + 6) { ball.y = PITCH.y + 6; ball.vy = Math.abs(ball.vy) * 0.72; }
  if (ball.y > PITCH.y + PITCH.h - 6) { ball.y = PITCH.y + PITCH.h - 6; ball.vy = -Math.abs(ball.vy) * 0.72; }
  // posts
  for (const px of [PITCH.x, PITCH.x + PITCH.w]) {
    for (const py of [400 - GOAL_H / 2, 400 + GOAL_H / 2]) {
      if (Math.hypot(ball.x - px, ball.y - py) < 13 && ball.z < 70 && !ball.owner) {
        ball.vx = -ball.vx * 0.68; ball.vy += (ball.y - py) * 6;
        sfx.post(); say("Off the post!"); crowdExcite = 1;
      }
    }
  }
}

function goal(who) {
  if (who === "blue") scoreB++; else scoreR++;
  lastScorer = who;
  state = "goal"; goalTimer = 2.6; shake = 9; flash = 0.85; crowdExcite = 1;
  sfx.whistle(1); sfx.crowd();
  say(who === "blue" ? "GOAL! Ember Cup FC score!" : "Goal for Red Rovers");
  const cols = who === "blue" ? ["#3fa9ff", "#ffffff", "#ffb020"] : ["#ff5a4e", "#ffffff", "#ffb020"];
  for (let i = 0; i < 130; i++) {
    confetti.push({
      x: 640 + (Math.random() - 0.5) * 700, y: 90 + Math.random() * 80,
      vx: (Math.random() - 0.5) * 160, vy: 40 + Math.random() * 150,
      rot: Math.random() * 6, vr: (Math.random() - 0.5) * 9,
      col: cols[i % cols.length], w: 6 + Math.random() * 7,
    });
  }
}

/* ---------- rendering ---------- */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCrowd(t) {
  ctx.fillStyle = "#0d2138"; ctx.fillRect(0, 0, W, 118);
  ctx.fillStyle = "#123152"; ctx.fillRect(0, 96, W, 22);
  const cols = ["#f2c14e", "#e8eef7", "#5aa9e6", "#ef6f6c", "#9be15d", "#f7f7f7"];
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 92; i++) {
      const x = 14 + i * 13.8 + (row % 2) * 6;
      const bounce = Math.abs(Math.sin(t * (2.2 + crowdExcite * 7) + i * 0.7 + row)) * (2 + crowdExcite * 9);
      const y = 24 + row * 19 - bounce;
      ctx.fillStyle = cols[(i * 7 + row * 3) % cols.length];
      ctx.beginPath(); ctx.arc(x, y, 4.6, 0, 7); ctx.fill();
      ctx.fillRect(x - 4, y + 4, 8, 8);
    }
  }
  ctx.fillStyle = "rgba(255,255,255,.92)";
  ctx.font = "bold 17px Verdana"; ctx.textAlign = "center";
  ctx.fillText("EMBER CUP FC  ·  THE LANTERN GROUND", 640, 112);
}

function drawPitch() {
  // mowing stripes
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i % 2 ? "#2e8b47" : "#35a052";
    ctx.fillRect(PITCH.x - 46 + i * ((PITCH.w + 92) / 12), PITCH.y - 26, (PITCH.w + 92) / 12, PITCH.h + 52);
  }
  ctx.strokeStyle = "rgba(255,255,255,.92)"; ctx.lineWidth = 3;
  ctx.strokeRect(PITCH.x, PITCH.y, PITCH.w, PITCH.h);
  ctx.beginPath(); ctx.moveTo(640, PITCH.y); ctx.lineTo(640, PITCH.y + PITCH.h); ctx.stroke();
  ctx.beginPath(); ctx.arc(640, 400, 82, 0, 7); ctx.stroke();
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(640, 400, 4, 0, 7); ctx.fill();
  for (const s of [0, 1]) {
    const gx = s === 0 ? PITCH.x : PITCH.x + PITCH.w;
    const dir = s === 0 ? 1 : -1;
    ctx.strokeRect(s === 0 ? gx : gx - 150, 400 - 150, 150, 300);
    ctx.strokeRect(s === 0 ? gx : gx - 58, 400 - 82, 58, 164);
    ctx.beginPath(); ctx.arc(gx + dir * 104, 400, 4, 0, 7); ctx.fill();
    // goal frame + net
    ctx.fillStyle = "rgba(255,255,255,.28)";
    ctx.fillRect(s === 0 ? gx - 34 : gx, 400 - GOAL_H / 2, 34, GOAL_H);
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 5;
    ctx.strokeRect(s === 0 ? gx - 34 : gx, 400 - GOAL_H / 2, 34, GOAL_H);
    ctx.lineWidth = 1; ctx.strokeStyle = "rgba(255,255,255,.55)";
    for (let i = 1; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(s === 0 ? gx - 34 : gx, 400 - GOAL_H / 2 + i * GOAL_H / 6);
      ctx.lineTo(s === 0 ? gx : gx + 34, 400 - GOAL_H / 2 + i * GOAL_H / 6);
      ctx.stroke();
    }
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,.92)";
  }
  // corner arcs
  for (const [cx, cy] of [[PITCH.x, PITCH.y], [PITCH.x + PITCH.w, PITCH.y], [PITCH.x, PITCH.y + PITCH.h], [PITCH.x + PITCH.w, PITCH.y + PITCH.h]]) {
    ctx.beginPath(); ctx.arc(cx, cy, 14, 0, 7); ctx.stroke();
  }
}

function drawPlayer(p, isMe) {
  const blue = p.team === 0;
  const shirt = p.role === "GK" ? "#ffd23f" : blue ? "#1f7ae0" : "#d63a2f";
  const shorts = blue ? "#0d2c52" : "#ffffff";
  const skin = ["#f1c27d", "#c68642", "#8d5524", "#ffdbac"][p.num % 4];
  const run = Math.hypot(p.vx, p.vy) > 24 ? Math.sin(p.runPhase * 4) : 0;
  ctx.fillStyle = "rgba(0,0,0,.28)";
  ctx.beginPath(); ctx.ellipse(p.x, p.y + 22, 15, 5, 0, 0, 7); ctx.fill();
  if (isMe) {
    ctx.strokeStyle = "#ffe45e"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(p.x, p.y + 22, 21, 8, 0, 0, 7); ctx.stroke();
    ctx.fillStyle = "#ffe45e";
    ctx.beginPath(); ctx.moveTo(p.x - 7, p.y - 38); ctx.lineTo(p.x + 7, p.y - 38); ctx.lineTo(p.x, p.y - 29); ctx.closePath(); ctx.fill();
  }
  // legs
  ctx.strokeStyle = skin; ctx.lineWidth = 6; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(p.x - 4, p.y + 8); ctx.lineTo(p.x - 5 + run * 8, p.y + 21); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(p.x + 4, p.y + 8); ctx.lineTo(p.x + 5 - run * 8, p.y + 21); ctx.stroke();
  // shorts + shirt
  ctx.fillStyle = shorts; rr(p.x - 10, p.y + 1, 20, 11, 3); ctx.fill();
  ctx.fillStyle = shirt; rr(p.x - 12, p.y - 17, 24, 21, 6); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,.9)";
  ctx.font = "bold 11px Verdana"; ctx.textAlign = "center";
  ctx.fillText(String(p.num), p.x, p.y - 2);
  // arms
  ctx.strokeStyle = shirt; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.moveTo(p.x - 11, p.y - 13); ctx.lineTo(p.x - 16, p.y - 2 - run * 5); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(p.x + 11, p.y - 13); ctx.lineTo(p.x + 16, p.y - 2 + run * 5); ctx.stroke();
  // head
  ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(p.x, p.y - 25, 8.5, 0, 7); ctx.fill();
  ctx.fillStyle = p.num % 3 ? "#2b2118" : "#5a3a1a";
  ctx.beginPath(); ctx.arc(p.x, p.y - 28, 8.5, Math.PI, 7); ctx.fill();
}

function drawBall() {
  ctx.fillStyle = "rgba(0,0,0,.3)";
  ctx.beginPath(); ctx.ellipse(ball.x, ball.y + 8, 10, 4, 0, 0, 7); ctx.fill();
  const by = ball.y - ball.z * 0.55;
  const r = 10 + ball.z * 0.02;
  ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(ball.x, by, r, 0, 7); ctx.fill();
  ctx.strokeStyle = "#222"; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.fillStyle = "#222";
  ctx.beginPath(); ctx.arc(ball.x, by, r * 0.34, 0, 7); ctx.fill();
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2 + ball.x * 0.02;
    ctx.beginPath(); ctx.arc(ball.x + Math.cos(a) * r * 0.72, by + Math.sin(a) * r * 0.72, r * 0.2, 0, 7); ctx.fill();
  }
}

function clockText() {
  const mins = Math.floor(clock / MATCH_SECONDS * 90);
  const secs = Math.floor((clock / MATCH_SECONDS * 90 - mins) * 60);
  return String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
}

function drawHUD(me) {
  ctx.fillStyle = "rgba(5,18,30,.88)"; rr(392, 126, 496, 46, 10); ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 1.5; rr(392, 126, 496, 46, 10); ctx.stroke();
  ctx.textAlign = "center"; ctx.fillStyle = "#7ec3ff";
  ctx.font = "bold 19px Verdana"; ctx.fillText("EMBER CUP", 492, 156);
  ctx.fillStyle = "#ffffff"; ctx.font = "bold 27px Verdana";
  ctx.fillText(scoreB + " – " + scoreR, 640, 158);
  ctx.fillStyle = "#ff9a8f"; ctx.font = "bold 19px Verdana";
  ctx.fillText("RED ROVERS", 792, 156);
  ctx.fillStyle = "#ffe45e"; ctx.font = "bold 17px Verdana";
  ctx.fillText("⏱ " + clockText(), 640, 190);
  // stamina + shot charge
  if (me && (state === "play" || state === "goal")) {
    ctx.fillStyle = "rgba(5,18,30,.75)"; rr(96, 668, 230, 34, 8); ctx.fill();
    ctx.fillStyle = "#cfe8ff"; ctx.font = "bold 12px Verdana"; ctx.textAlign = "left";
    ctx.fillText("STAMINA", 108, 690);
    ctx.fillStyle = "rgba(255,255,255,.25)"; rr(182, 678, 132, 13, 6); ctx.fill();
    ctx.fillStyle = me.stamina > 0.3 ? "#54e07a" : "#ff5a4e";
    rr(182, 678, 132 * me.stamina, 13, 6); ctx.fill();
  }
  if (shotCharge >= 0) {
    ctx.fillStyle = "rgba(5,18,30,.8)"; rr(540, 656, 200, 30, 8); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.25)"; rr(552, 666, 176, 11, 5); ctx.fill();
    ctx.fillStyle = shotCharge > 0.8 ? "#ff5a4e" : "#ffb020";
    rr(552, 666, 176 * shotCharge, 11, 5); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 11px Verdana"; ctx.textAlign = "center";
    ctx.fillText("SHOT POWER", 640, 652);
  }
  if (messageT > 0 && message) {
    ctx.font = "bold 24px Verdana"; ctx.textAlign = "center";
    ctx.fillStyle = "rgba(5,18,30,.72)";
    const w = ctx.measureText(message).width + 44;
    rr(640 - w / 2, 612, w, 40, 10); ctx.fill();
    ctx.fillStyle = "#ffffff"; ctx.fillText(message, 640, 640);
  }
  if (showHelp && state === "play") {
    ctx.fillStyle = "rgba(5,18,30,.68)"; rr(842, 668, 346, 34, 8); ctx.fill();
    ctx.fillStyle = "#e8f4ff"; ctx.font = "13px Verdana"; ctx.textAlign = "center";
    ctx.fillText("Move WASD · Pass J · Shoot hold K · Sprint Shift · Press K", 1015, 690);
  }
}

function drawOverlay(t) {
  if (state === "title") {
    ctx.fillStyle = "rgba(4,16,26,.62)"; ctx.fillRect(0, 118, W, H - 118);
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffe45e"; ctx.font = "bold 76px Verdana";
    ctx.fillText("EMBER CUP FC", 640, 300);
    ctx.fillStyle = "#ffffff"; ctx.font = "24px Verdana";
    ctx.fillText("A two-minute mini match: pass, press, and bend a rising shot home.", 640, 344);
    ctx.font = "bold 21px Verdana";
    DIFFS.forEach((d, i) => {
      ctx.fillStyle = i === diff ? "#ffe45e" : "rgba(255,255,255,.65)";
      ctx.fillText((i + 1) + "  " + d.name, 500 + i * 140, 404);
    });
    ctx.fillStyle = "#ffffff"; ctx.font = "19px Verdana";
    ctx.fillText("Move WASD / arrows · Pass J · Hold K to charge a shot · Shift sprint · K again to press", 640, 458);
    ctx.fillText("Touch: left stick + PASS / SHOOT / SPRINT buttons", 640, 490);
    const pulse = 0.72 + Math.sin(t * 4) * 0.28;
    ctx.fillStyle = "rgba(255,228,94," + pulse + ")"; ctx.font = "bold 28px Verdana";
    ctx.fillText("Press ENTER or tap to kick off", 640, 556);
  } else if (state === "goal") {
    ctx.textAlign = "center";
    ctx.font = "bold 96px Verdana";
    ctx.fillStyle = lastScorer === "blue" ? "#7ec3ff" : "#ff9a8f";
    ctx.strokeStyle = "rgba(0,0,0,.55)"; ctx.lineWidth = 8;
    ctx.strokeText("GOAL!", 640, 372);
    ctx.fillText("GOAL!", 640, 372);
  } else if (state === "fulltime") {
    ctx.fillStyle = "rgba(4,16,26,.66)"; ctx.fillRect(0, 118, W, H - 118);
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffe45e"; ctx.font = "bold 68px Verdana";
    ctx.fillText("FULL TIME", 640, 306);
    ctx.fillStyle = "#ffffff"; ctx.font = "bold 44px Verdana";
    ctx.fillText("Ember Cup " + scoreB + " – " + scoreR + " Red Rovers", 640, 378);
    ctx.font = "25px Verdana";
    ctx.fillText(scoreB > scoreR ? "🏆 The Lantern Ground erupts — you win the cup!" :
      scoreB === scoreR ? "Honours even. The crowd applauds both sides." :
      "Red Rovers take it. Shape the next move better.", 640, 434);
    ctx.fillStyle = "#ffe45e"; ctx.font = "bold 24px Verdana";
    ctx.fillText("Press ENTER or tap for another match", 640, 512);
  } else if (state === "paused") {
    ctx.fillStyle = "rgba(4,16,26,.55)"; ctx.fillRect(0, 118, W, H - 118);
    ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.font = "bold 52px Verdana";
    ctx.fillText("PAUSED — press P", 640, 400);
  }
}

function render(t) {
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  ctx.fillStyle = "#1d6b38"; ctx.fillRect(-20, -20, W + 40, H + 40);
  drawCrowd(t);
  drawPitch();
  const me = players.length ? controlled() : null;
  const sorted = [...players].sort((a, b) => a.y - b.y);
  for (const p of sorted) drawPlayer(p, p === me && state !== "title");
  drawBall();
  for (const c of confetti) {
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot);
    ctx.fillStyle = c.col; ctx.fillRect(-c.w / 2, -3, c.w, 6);
    ctx.restore();
  }
  ctx.restore();
  if (flash > 0) { ctx.fillStyle = "rgba(255,255,220," + flash * 0.35 + ")"; ctx.fillRect(0, 0, W, H); }
  drawHUD(me);
  drawOverlay(t);
}

/* demo hooks for screenshots: ?demo=play|goal|fulltime */
const demo = new URLSearchParams(location.search).get("demo");
kickoff(0);
if (demo === "play") {
  state = "play"; clock = 47; scoreB = 1; scoreR = 1;
  const fw = players.find(p => p.team === 0 && p.role === "FW");
  fw.x = 880; fw.y = 350; ball.owner = fw; dribble(fw, 0);
  say("Shape the move — pass or shoot!");
} else if (demo === "goal") {
  state = "goal"; clock = 83; scoreB = 2; scoreR = 1; lastScorer = "blue"; goalTimer = 99;
  ball.x = 1206; ball.y = 382; ball.owner = null; crowdExcite = 1;
  goalConfettiOnly();
} else if (demo === "fulltime") {
  state = "fulltime"; clock = MATCH_SECONDS; scoreB = 3; scoreR = 2; crowdExcite = 1;
}
function goalConfettiOnly() {
  const cols = ["#3fa9ff", "#ffffff", "#ffb020"];
  for (let i = 0; i < 130; i++) confetti.push({
    x: 640 + (Math.random() - 0.5) * 760, y: 120 + Math.random() * 260,
    vx: (Math.random() - 0.5) * 60, vy: 30 + Math.random() * 90,
    rot: Math.random() * 6, vr: (Math.random() - 0.5) * 4, col: cols[i % 3], w: 6 + Math.random() * 7,
  });
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  if (!demo) update(dt);
  else { messageT = 3; }
  render(now / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
