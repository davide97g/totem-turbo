import { beam, initAudio, isMuted, pauseMusic, setKey, setTempo, setUfo, sfx, startMusic, stopMusic, thrust, toggleMute } from "./audio";
import { BIOMES, drawCeiling, drawGround, drawSpace, setBgDims, warm } from "./bg";
import { A, put, putHalf, ready, setRes, strip, wOf, type Img } from "./art";
import { C, checker, FONT, fontPx, OUTLINE, textWidth, type Col } from "./pix";
import { board, displayName, player, setNick, submit, type Board } from "./scores";

// Totem Turbo (ex Astromicio): un pezzo di totem col razzo attraversa cinque tappe, dal canyon all'aurora.
// Tieni premuto per salire. Gli anelli d'oro alzano il moltiplicatore dei cristalli, un anello mancato lo azzera.
// Coordinate logiche (~480x270); dalla v09 il buffer è a piena risoluzione (scala S) e la grafica è dipinta (src/art.ts).

const COVER = new URLSearchParams(location.search).has("cover");
const SPARK = [C.W, C.F7, C.F6, C.F5, C.F4];
const ZAPC = [C.W, C.T5, C.T4, C.B4];

// ---------- utilità ----------
const rnd = Math.random;
const rand = (a: number, b: number) => a + rnd() * (b - a);
const rint = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

// ---------- canvas a scala intera ----------
const canvas = document.getElementById("game") as HTMLCanvasElement;
// un solo canvas, senza buffer intermedio (v10: la copia a schermo intero costava metà della GPU)
const g = canvas.getContext("2d", { alpha: false })!;
let VW = 480;
let VH = 270;
let S = 2; // pixel del dispositivo per pixel logico
let R = 2; // pixel del canvas per pixel logico: S con un tetto sui pixel totali (il CSS ingrandisce il resto)
const MAX_PX = 2_000_000;
let CEIL = 24;
let FLOOR = 244;

function layout() {
  const dpr = window.devicePixelRatio || 1;
  if (COVER) {
    VW = 315;
    VH = 250;
    S = Math.max(1, Math.round(2 * dpr));
  } else {
    const Wd = window.innerWidth * dpr;
    const Hd = window.innerHeight * dpr;
    S = Math.max(1, window.innerWidth >= window.innerHeight ? Hd / 300 : Wd / 360);
    VW = Math.min(Math.ceil(Wd / S), 720);
    VH = Math.min(Math.ceil(Hd / S), 960);
  }
  // fascia di volo: al massimo 290 pixel, il resto è spazio sopra e suolo sotto
  const band = Math.min(VH - 58, VW < VH ? 340 : 290);
  const extra = VH - 58 - band;
  // in verticale lo spazio in più va quasi tutto sopra: il suolo resta vicino al pollice
  CEIL = 34 + Math.round(extra * (VW < VH ? 0.72 : 0.55));
  FLOOR = CEIL + band;
  R = Math.min(S, Math.sqrt(MAX_PX / (VW * VH)));
  canvas.width = Math.round(VW * R);
  canvas.height = Math.round(VH * R);
  setRes(R);
  canvas.style.width = `${(VW * S) / dpr}px`;
  canvas.style.height = `${(VH * S) / dpr}px`;
  nickForm.style.setProperty("--u", `${S / dpr}px`);
  formY = -1;
  setBgDims(VW, VH, CEIL, FLOOR);
  // i settori dopo il primo si preparano uno alla volta, senza bloccare il gioco
  BIOMES.forEach((_, i) => setTimeout(() => warm(i), 300 + i * 250));
}
window.addEventListener("resize", () => {
  layout();
  if (state === "title") reset();
});

// ---------- storage ----------
function loadBest(): number {
  try {
    return Number(localStorage.getItem("totem-turbo-best") || 0);
  } catch {
    return 0;
  }
}
function saveBest(v: number) {
  try {
    localStorage.setItem("totem-turbo-best", String(v));
  } catch {
    /* pazienza */
  }
}

// ---------- nick + classifica ----------
const nickForm = document.getElementById("nick") as HTMLFormElement;
const nickInput = nickForm.querySelector("input")!;
nickInput.value = player().nick || "";
nickForm.addEventListener("submit", (e) => {
  e.preventDefault();
  setNick(nickInput.value);
  nickInput.blur();
  initAudio();
  startGame();
});
document.getElementById("skip")!.addEventListener("click", () => {
  initAudio();
  startGame();
});
let lb: Board | null = null;
let lbState: "idle" | "loading" | "ok" | "off" = "idle";
function showForm(on: boolean) {
  if (!on && nickForm.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  nickForm.hidden = !on;
  if (on && !isTouch && !matchMedia("(pointer: coarse)").matches) setTimeout(() => nickInput.focus(), 0);
}
let formY = -1;
function placeForm(y: number) {
  if (y === formY) return;
  formY = y;
  const r = canvas.getBoundingClientRect();
  nickForm.style.top = `${r.top + (y * r.height) / VH}px`;
}

// ---------- input: un solo tasto ----------
const keys = new Set<string>();
const pointers = new Set<number>();
let pressQueued = false; // fronte di salita (UFO, menu)
let isTouch = matchMedia("(pointer: coarse)").matches;
const FLY_KEYS = [" ", "arrowup", "w", "z", "x", "enter"];
const held = () => pointers.size > 0 || FLY_KEYS.some((k) => keys.has(k));

window.addEventListener("keydown", (e) => {
  if (!nickForm.hidden && nickForm.contains(e.target as Node)) return; // si sta scrivendo il nick
  if ([" ", "ArrowUp", "ArrowDown"].includes(e.key)) e.preventDefault();
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  initAudio();
  if (k === "escape" && state === "over" && overDelay <= 0) return toTitle();
  if (k === "m") return void toggleMute();
  if (k === "p") return togglePause();
  keys.add(k);
  if (FLY_KEYS.includes(k)) press();
});
window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener("blur", () => {
  keys.clear();
  pointers.clear();
});

// bottoni dell'HUD (in pixel logici)
const btnMute = () => ({ x: VW - 19, y: 4, w: 15, h: 15 });
const btnPause = () => ({ x: VW - 37, y: 4, w: 15, h: 15 });
const inside = (b: { x: number; y: number; w: number; h: number }, x: number, y: number) =>
  x >= b.x - 3 && x <= b.x + b.w + 3 && y >= b.y - 3 && y <= b.y + b.h + 3;

window.addEventListener(
  "pointerdown",
  (e) => {
    if (!nickForm.hidden && nickForm.contains(e.target as Node)) return;
    if (e.pointerType === "touch") isTouch = true;
    initAudio();
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * VW;
    const y = ((e.clientY - r.top) / r.height) * VH;
    if (state === "play" || state === "dying") {
      if (inside(btnMute(), x, y)) return void toggleMute();
      if (state === "play" && inside(btnPause(), x, y)) return togglePause();
    }
    e.preventDefault();
    pointers.add(e.pointerId);
    press();
  },
  { passive: false },
);
for (const ev of ["pointerup", "pointercancel"] as const) window.addEventListener(ev, (e) => pointers.delete(e.pointerId));
window.addEventListener("contextmenu", (e) => e.preventDefault());
document.addEventListener(
  "touchstart",
  (e) => {
    if (nickForm.hidden || !nickForm.contains(e.target as Node)) e.preventDefault();
  },
  { passive: false },
);

function press() {
  if (paused) {
    togglePause();
    return;
  }
  pressQueued = true;
}

let paused = false;
function togglePause() {
  if (state !== "play") return;
  paused = !paused;
  pauseMusic(paused);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "play" && !paused) togglePause();
});

// ---------- settori ----------
const ZONE_M = 600;
const ZONE_PX = ZONE_M * 10;
const zoneIdx = (m: number) => Math.floor(m / ZONE_M);
const biomeOf = (zi: number) => ((zi % BIOMES.length) + BIOMES.length) % BIOMES.length;

// ---------- mondo ----------
type Gate = { x: number; y: number; len: number; ang: number; spin: number; arc: boolean; period: number; on: number; phase: number; anchor: 0 | 1 | -1; near: boolean; done: boolean; dead: boolean };
type Rock = { x: number; y: number; vx: number; vy: number; r: number; size: number; rot: number; vr: number; dead: boolean; near: boolean; done: boolean };
type Probe = { y: number; t: number; phase: "warn" | "lock" | "fly"; x: number; near: boolean; dead: boolean };
type Beam = { y: number; t: number; phase: "warn" | "charge" | "fire" | "off"; near: boolean };
type Gem = { x: number; y: number; big: boolean; taken: boolean; magnet: boolean };
type Ring = { x: number; y: number; state: "wait" | "done" | "missed" };
type Pod = { x: number; y: number; taken: boolean };
type Particle = { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number; grav: number; kind: "sq" | "spark" | "smoke" | "plus" };
type Boom = { x: number; y: number; t: number };
type Popup = { x: number; y: number; text: string; color: string; t: number; big: boolean };

let gates: Gate[] = [];
let rocks: Rock[] = [];
let probes: Probe[] = [];
let beams: Beam[] = [];
let gems: Gem[] = [];
let rings: Ring[] = [];
let pods: Pod[] = [];
let parts: Particle[] = [];
let booms: Boom[] = [];
let popups: Popup[] = [];

type Mount = "none" | "ufo" | "warp";
const P = {
  x: 0,
  y: 0,
  vy: 0,
  mount: "none" as Mount,
  mountT: 0,
  magnet: 0,
  shield: false,
  inv: 0,
  ground: false,
  dvx: 0,
  dyingT: 0,
  rot: 0,
  spin: 0,
  runT: 0,
  thrusting: false,
};

type State = "title" | "play" | "dying" | "over";
let state: State = "title";
let camX = 0;
let speed = 140;
let speedMul = 1;
let dist = 0;
let pts = 0; // punti oltre ai metri
let mult = 1;
let streak = 0; // anelli di fila
let gemsTotal = 0;
let best = loadBest();
let clock = 0;
let shake = 0;
let flash = 0;
let flashColor: Col = C.W;
let hitstop = 0;
let overDelay = 0;
let overLine = "";
let nextX = 0;
let nextRing = 0;
let probeT = 0;
let beamT = 0;
let lastZone = 0;
let banner = 0;
let bannerText = "";
let bannerSub = "";
let podCooldown = 0;
let autopilot = false;
let wasHeld = false;
let godMode = false; // solo test in locale
let lastKill = "";

const OVER_LINES = ["LEGNO STORTO", "TRUCIOLI OVUNQUE", "IL FULMINE ERA ACCESO", "UNA PIGNA DI TROPPO", "TOTEM A TERRA", "SCHEGGE DI SCONFORTO"];
const NEAR_WORDS = ["PER UN PELO!", "PIUME SALVE!", "SFIORATO!", "UHH!"];

// ---------- missioni della corsa ----------
type Mission = { id: string; text: string; goal: number; v: number; done: boolean };
const POOL: [string, string, number][] = [
  ["gems", "RACCOGLI 150 GETTONI", 150],
  ["near", "5 SFIORATI", 5],
  ["rings", "3 CERCHI DI FILA", 3],
  ["dist", "ARRIVA A 1200 M", 1200],
  ["pods", "APRI 2 ZUCCHE", 2],
  ["smash", "SFONDA 4 OSTACOLI", 4],
  ["air", "400 M SENZA TOCCARE TERRA", 400],
  ["ground", "CORRI 100 M A TERRA", 100],
];
let missions: Mission[] = [];
const stat = { near: 0, pods: 0, smash: 0, air: 0, ground: 0, groundRun: 0, airRun: 0, bestStreak: 0 };
function newMissions() {
  const pool = [...POOL];
  missions = [];
  for (let i = 0; i < 3; i++) {
    const [id, text, goal] = pool.splice(Math.floor(rnd() * pool.length), 1)[0];
    missions.push({ id, text, goal, v: 0, done: false });
  }
}
function checkMissions() {
  if (state !== "play" || autopilot) return;
  for (const m of missions) {
    if (m.done) continue;
    m.v = { gems: gemsTotal, near: stat.near, rings: stat.bestStreak, dist: Math.floor(dist), pods: stat.pods, smash: stat.smash, air: Math.floor(stat.air), ground: Math.floor(stat.ground) }[m.id] ?? 0;
    if (m.v >= m.goal) {
      m.done = true;
      pts += 250;
      sfx.mission();
      popup(P.x + camX, CEIL + 50, "MISSIONE COMPIUTA +250", C.N4, true);
    }
  }
}

// difficoltà 0…1: parte quasi da zero e sale piano (al quadrato), al massimo a 8000 m. Prima (fino alla v12) era
// lineare su 3000 m: troppo dura all'inizio.
const D = () => clamp(dist / 8000, 0, 1) ** 2;
const SPEED0 = 140;
const speedAt = (m: number) => SPEED0 + Math.min(200, m * 0.03);

function reset() {
  gates = [];
  rocks = [];
  probes = [];
  beams = [];
  gems = [];
  rings = [];
  pods = [];
  parts = [];
  booms = [];
  popups = [];
  camX = 0;
  speed = SPEED0;
  speedMul = 1;
  dist = 0;
  pts = 0;
  mult = 1;
  streak = 0;
  gemsTotal = 0;
  for (const k of Object.keys(stat) as (keyof typeof stat)[]) stat[k] = 0;
  P.x = Math.round(VW * (VW < 400 ? 0.22 : 0.26));
  P.y = FLOOR - 13;
  P.vy = 0;
  P.mount = "none";
  P.mountT = 0;
  P.magnet = 0;
  P.shield = false;
  P.inv = 0;
  P.rot = 0;
  P.spin = 0;
  P.ground = true;
  nextX = VW + 80;
  nextRing = VW * 2.4;
  probeT = 12;
  beamT = 14;
  lastZone = 0;
  banner = 0;
  podCooldown = 2200;
  hitstop = 0;
  setUfo(false);
  setKey(0);
  beam(false);
  newMissions();
  fillWorld();
}

// ---------- generazione ----------
const bandTop = () => CEIL + 4;
const bandBot = () => FLOOR - 4;
function fillWorld() {
  // la pausa tra un gruppo e l'altro è in tempo, non in pixel: a tutta velocità resta giocabile
  while (nextX < camX + VW + 100) {
    if (nextRing < nextX + 160 && dist > 30) {
      const rx = Math.max(nextRing, nextX + 30);
      const ry = Math.round(rand(bandTop() + 40, bandBot() - 40));
      rings.push({ x: rx, y: ry, state: "wait" });
      gemLine(rx - 90, ry, 6);
      nextX = rx + 70 + speed * 0.3;
      nextRing = rx + rand(1300, 1800) + D() * 300;
      continue;
    }
    nextX += spawnPattern(nextX) + speed * rand(1.4, 2.1) * (1 - D() * 0.62);
  }
}

function addGate(x: number, y: number, len: number, ang: number, o: Partial<Gate> = {}) {
  const hy = (Math.abs(Math.sin(ang)) * len) / 2;
  y = clamp(y, bandTop() + hy, bandBot() - hy);
  gates.push({ x, y, len, ang, spin: 0, arc: false, period: 0, on: 0, phase: 0, anchor: 0, near: false, done: false, dead: false, ...o });
}
function gemLine(x: number, y: number, n: number, dy = 0) {
  for (let i = 0; i < n; i++) gems.push({ x: x + i * 14, y: clamp(y + dy * i, bandTop() + 6, bandBot() - 8), big: false, taken: false, magnet: false });
  return n * 14;
}
const SHAPES = [
  ["..#..", ".###.", "#####", ".###.", "..#.."], // rombo
  ["#...#", "##.##", "#####", "#.#.#", "#####", ".###."], // testa di gatto
  ["..#..", "..#..", "#####", ".###.", ".#.#.", "#...#"], // stella
  [".#.#.", "#####", "#####", ".###.", "..#.."], // cuore
];

function spawnPattern(x: number): number {
  const d = D();
  const H = bandBot() - bandTop();
  const r = rnd();
  // capsula dei potenziamenti ogni tanto
  if (podCooldown <= 0 && x > 1400) {
    podCooldown = rand(2000, 3000);
    const y = rand(bandTop() + 30, bandBot() - 40);
    pods.push({ x, y, taken: false });
    gemLine(x + 30, y, 4);
    return 90;
  }
  // all'inizio tanti cristalli e pause, poi sempre più ostacoli
  if (r < 0.24 + 0.26 * (1 - d) || x < VW * 2.2) {
    // formazione di cristalli
    const k = rnd();
    const y = rand(bandTop() + 24, bandBot() - 40);
    if (k < 0.3) return gemLine(x, y, rint(8, 14));
    if (k < 0.6) {
      const n = rint(12, 18);
      const amp = rand(20, 44);
      for (let i = 0; i < n; i++) gems.push({ x: x + i * 13, y: clamp(y + Math.sin(i * 0.5) * amp, bandTop() + 6, bandBot() - 8), big: false, taken: false, magnet: false });
      return n * 13;
    }
    const sh = pick(SHAPES);
    const y0 = clamp(y - 30, bandTop() + 6, bandBot() - sh.length * 14 - 4);
    sh.forEach((row, ry) =>
      [...row].forEach((ch, rx) => {
        if (ch === "#") gems.push({ x: x + rx * 14, y: y0 + ry * 14, big: rx === 2 && ry === 2, taken: false, magnet: false });
      }),
    );
    return sh[0].length * 14;
  }
  // quale ostacolo: i più cattivi si sbloccano coi metri
  const o = rnd();
  if (o < 0.3 || (o >= 0.92 && dist < 700)) {
    // una barriera, a volte rotante
    const len = rand(50, 76) + d * 56;
    const ang = pick([0, Math.PI / 2, Math.PI / 2, Math.PI / 4, -Math.PI / 4]);
    const spin = d > 0.2 && rnd() < 0.35 ? pick([-1, 1]) * rand(1, 1.8 + d) : 0;
    addGate(x + 30, rand(bandTop(), bandBot()), spin ? len * 0.85 : len, ang, { spin });
    if (rnd() < 0.6) gemLine(x - 10, rnd() < 0.5 ? bandTop() + 14 : bandBot() - 16, 5);
    return 60;
  }
  if (o < 0.48) {
    // porta: due verticali, si passa nel buco
    const gap = 108 - d * 34;
    const mid = rand(bandTop() + gap / 2 + 24, bandBot() - gap / 2 - 24);
    const l1 = mid - gap / 2 - bandTop();
    const l2 = bandBot() - (mid + gap / 2);
    if (l1 > 20) addGate(x + 14, bandTop() + l1 / 2, l1, Math.PI / 2);
    if (l2 > 20) addGate(x + 14, bandBot() - l2 / 2, l2, Math.PI / 2);
    gemLine(x - 30, mid, 6);
    return 60;
  }
  if (o < 0.64 && dist > 300) {
    // archi elettrici a intermittenza: colonne dal suolo e dal soffitto
    const n = d > 0.35 ? 3 : 2;
    const gap = Math.max(110, speed * 0.75);
    const period = 2.2 - d * 0.5;
    for (let i = 0; i < n; i++) {
      const fromTop = i % 2 === 1;
      const len = H * rand(0.5, 0.62);
      addGate(x + i * gap, fromTop ? bandTop() - 4 + len / 2 : bandBot() + 4 - len / 2, len + 8, Math.PI / 2, { arc: true, period, on: period * 0.5, phase: -i * 0.35, anchor: fromTop ? -1 : 1 });
    }
    return n * gap;
  }
  if (o < 0.8) {
    // slalom: alto, basso, alto
    const n = d > 0.4 ? 3 : 2;
    const len = H * 0.5;
    const gap = Math.max(120, speed * 0.85);
    const first = rnd() < 0.5 ? 0 : 1;
    for (let i = 0; i < n; i++) {
      const top = i % 2 === first;
      addGate(x + i * gap, top ? bandTop() + len / 2 : bandBot() - len / 2, len, Math.PI / 2);
    }
    return n * gap;
  }
  if (o < 0.92 && dist > 500) {
    // sciame di asteroidi che vengono incontro
    const n = rint(2, 3 + Math.round(d * 4));
    for (let i = 0; i < n; i++) {
      const size = rnd() < 0.3 ? 2 : rnd() < 0.6 ? 1 : 0;
      const rr = [7, 11, 16][size];
      rocks.push({ x: x + i * rand(60, 90), y: rand(bandTop() + rr, bandBot() - rr), vx: -rand(20, 60 + d * 40), vy: rand(-28, 28), r: rr, size, rot: rnd() * 6.28, vr: rand(-2.5, 2.5), dead: false, near: false, done: false });
    }
    return n * 75;
  }
  // scala di diagonali
  const gap = Math.max(80, speed * 0.55);
  for (let i = 0; i < 3; i++) addGate(x + i * gap, bandTop() + H * (0.25 + i * 0.25), 62, (Math.PI / 4) * (i % 2 ? -1 : 1));
  return gap * 3;
}

// ---------- effetti ----------
function burst(x: number, y: number, colors: readonly string[], n: number, sp = 140, grav = 260, size = 1, kind: Particle["kind"] = "sq") {
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const s = sp * (0.3 + rnd() * 0.7);
    const life = rand(0.3, 0.8);
    parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life, max: life, color: pick(colors), size, grav, kind });
  }
}
// i popup vivono sullo schermo: nascono dove succede la cosa, poi salgono
function popup(x: number, y: number, text: string, color: Col, big = false) {
  popups.push({ x: x - camX, y, text, color, t: 0, big });
}
function explode(x: number, y: number, big = true) {
  booms.push({ x, y, t: 0 });
  burst(x, y, SPARK, big ? 26 : 12, big ? 200 : 140, 180, 1, "spark");
  for (let i = 0; i < (big ? 6 : 3); i++) parts.push({ x: x + rand(-6, 6), y: y + rand(-6, 6), vx: rand(-40, 40), vy: rand(-50, -10), life: 0.9, max: 0.9, color: pick([C.G2, C.S4, C.G3]), size: rint(2, 4), grav: -20, kind: "smoke" });
}

// ---------- partita ----------
function startGame() {
  showForm(false);
  pressQueued = false;
  paused = false;
  autopilot = false;
  sfx.select();
  reset();
  state = "play";
  wasHeld = false;
  banner = 4;
  bannerText = BIOMES[0].name;
  bannerSub = "TAPPA 1";
  startMusic();
}
function toTitle() {
  state = "title";
  nickInput.value = player().nick || "";
  reset();
  showForm(true);
}

function hit(kind: "zap" | "boom" | "rock") {
  if (state !== "play" || P.inv > 0 || godMode || autopilot) return;
  if (P.mount === "warp") return;
  if (P.mount === "ufo") {
    // l'UFO salta in aria e il gatto ne esce
    P.mount = "none";
    setUfo(false);
    P.inv = 1.6;
    P.vy = -260;
    sfx.boom();
    explode(P.x + camX, P.y);
    shake = 0.35;
    hitstop = 0.08;
    popup(P.x + camX, P.y - 30, "CANOA PERSA!", C.T4);
    return;
  }
  if (P.shield) {
    P.shield = false;
    P.inv = 1.3;
    buzz(50);
    sfx.pop();
    burst(P.x + camX, P.y, [C.T4, C.T5, C.W], 40, 220, 0, 1, "spark");
    shake = 0.25;
    hitstop = 0.06;
    popup(P.x + camX, P.y - 30, "PIUME VOLATE VIA!", C.T5);
    return;
  }
  die(kind);
}

const buzz = (ms: number | number[]) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* niente vibrazione */
  }
};
function die(kind: "zap" | "boom" | "rock") {
  lastKill = kind;
  buzz([60, 40, 120]);
  state = "dying";
  thrust(false);
  beam(false);
  if (kind === "zap") sfx.zap();
  else sfx.boom();
  sfx.bonk();
  P.dvx = speed * speedMul;
  P.vy = -260;
  P.spin = 9;
  P.dyingT = 0;
  shake = 0.6;
  hitstop = 0.16;
  flash = 0.25;
  flashColor = kind === "zap" ? C.T5 : C.F6;
  if (kind === "zap") burst(P.x + camX, P.y, ZAPC, 40, 220, 200, 1, "spark");
  else explode(P.x + camX, P.y);
  setUfo(false);
}

function gameOver() {
  state = "over";
  const sc = score();
  overLine = pick(OVER_LINES);
  if (sc > best) {
    best = sc;
    saveBest(best);
  }
  lb = null;
  lbState = "loading";
  const run = sc > 0 ? submit(sc, Math.floor(dist), stat.bestStreak) : Promise.resolve(null);
  run
    .then(() => board(5))
    .then((b) => {
      lb = b;
      lbState = b ? "ok" : "off";
    });
  sfx.over();
  stopMusic();
  overDelay = 0.9;
  pressQueued = false;
}
const score = () => Math.floor(dist) + pts;

type Power = "shield" | "magnet" | "ufo" | "warp";
function givePod(force?: Power) {
  const opts: Power[] = [];
  if (P.mount === "none") opts.push("ufo", "warp");
  if (!P.shield) opts.push("shield");
  if (P.magnet <= 0) opts.push("magnet");
  sfx.pod();
  stat.pods++;
  burst(P.x + camX, P.y, [C.M4, C.M5, C.M6, C.W], 30, 180, 80, 1, "plus");
  flash = 0.12;
  flashColor = C.M6;
  if (!opts.length && !force) {
    pts += 100;
    popup(P.x + camX, P.y - 20, "+100", C.F6);
    return;
  }
  const o = force ?? pick(opts);
  if (o === "ufo") {
    P.mount = "ufo";
    P.mountT = 14;
    setUfo(true);
    sfx.ufo();
    popup(P.x + camX, P.y - 30, "CANOA VOLANTE!", C.T5, true);
  } else if (o === "warp") {
    P.mount = "warp";
    P.mountT = 4.5;
    sfx.warp();
    popup(P.x + camX, P.y - 30, "AQUILA DEL TUONO!", C.F6, true);
  } else if (o === "shield") {
    P.shield = true;
    sfx.shield();
    popup(P.x + camX, P.y - 30, "CERCHIO DI PIUME!", C.T5, true);
  } else {
    P.magnet = 10;
    sfx.shield();
    popup(P.x + camX, P.y - 30, "CALAMITA!", C.M5, true);
  }
}

// ---------- update ----------
function update(dt: number) {
  clock += dt;
  if (hitstop > 0) {
    hitstop -= dt;
    return;
  }
  if (state === "title") {
    autopilot = true;
    if (pressQueued) {
      // tocco o tasto fuori dal form: si gioca col nick che c'è
      pressQueued = false;
      startGame();
      return;
    }
    simulate(dt);
    return;
  }
  if (state === "over") {
    overDelay -= dt;
    updateFx(dt);
    if (pressQueued && overDelay <= 0) {
      initAudio();
      startGame();
    }
    pressQueued = false;
    return;
  }
  if (paused) return;
  simulate(dt);
}

function hitCenter() {
  if (P.mount === "ufo") return { x: P.x + camX, y: P.y - 2, r: 12 };
  return { x: P.x + camX, y: P.y - 1, r: 7 };
}

function simulate(dt: number) {
  const playing = state === "play";
  speed = speedAt(dist);
  speedMul = lerp(speedMul, P.mount === "warp" ? 2.2 : 1, 1 - Math.exp(-dt * 4));
  let vx = speed * speedMul;
  if (state === "dying") {
    P.dvx = Math.max(0, P.dvx - (P.ground ? 300 : 60) * dt);
    vx = P.dvx;
  }
  camX += vx * dt;
  dist = camX / 10;
  podCooldown -= vx * dt;
  setTempo(clamp(dist / 3000, 0, 1));

  // cambio settore
  const zi = zoneIdx(dist);
  if (zi !== lastZone) {
    lastZone = zi;
    if (playing) {
      banner = 3.5;
      bannerText = BIOMES[biomeOf(zi)].name;
      bannerSub = `TAPPA ${zi + 1}`;
      sfx.zone();
      setKey(biomeOf(zi));
      pts += 100;
    }
  }
  banner -= dt;

  // giocatore
  const h = held() || (autopilot && autoHold());
  const edge = pressQueued;
  pressQueued = false;
  if (playing || state === "title") updatePlayer(dt, h, edge, vx);
  else updateDying(dt);

  if (state !== "dying" || P.dvx > 0) fillWorld();
  const hc = hitCenter();
  // colpi perdonati all'inizio: chi sfiora passa (−2 px a 0 m, +2 px a difficoltà piena, come prima della v13)
  const slack = -2 + 4 * D();
  const canHit = playing && !autopilot;
  const warp = P.mount === "warp";
  const smash = (x: number, y: number) => {
    explode(x, y, false);
    sfx.smash();
    shake = Math.max(shake, 0.15);
    pts += 25;
    stat.smash++;
    popup(x, y - 12, "+25", C.F6);
  };

  // barriere e archi
  for (const l of gates) {
    if (l.dead) continue;
    l.ang += l.spin * dt;
    if (l.x < camX - 120 || l.x > camX + VW + 120) continue;
    const live = !l.arc || arcOn(l) > 0;
    const ca = Math.cos(l.ang);
    const sa = Math.sin(l.ang);
    const ax = l.x - (ca * l.len) / 2;
    const ay = l.y - (sa * l.len) / 2;
    const bx = l.x + (ca * l.len) / 2;
    const by = l.y + (sa * l.len) / 2;
    const d = segDist(hc.x, hc.y, ax, ay, bx, by);
    if (canHit && live && d < hc.r + slack) {
      if (warp) {
        l.dead = true;
        smash(l.x, l.y);
      } else hit("zap");
    } else if (live && d < hc.r + 14) l.near = true;
    if (canHit && !l.done && l.near && Math.max(ax, bx) < hc.x - 14) {
      l.done = true;
      nearMiss(hc.x, hc.y);
    }
    if (live && rnd() < dt * 8) {
      const t = rnd();
      parts.push({ x: lerp(ax, bx, t), y: lerp(ay, by, t), vx: rand(-40, 40), vy: rand(-60, 20), life: 0.25, max: 0.25, color: pick(l.arc ? ZAPC : SPARK), size: 1, grav: 200, kind: "sq" });
    }
  }
  gates = gates.filter((l) => l.x > camX - 160);

  // asteroidi alla deriva
  for (const r of rocks) {
    r.x += r.vx * dt;
    r.y += r.vy * dt;
    r.rot += r.vr * dt;
    if (r.y < bandTop() + r.r || r.y > bandBot() - r.r) {
      r.vy = -r.vy;
      r.y = clamp(r.y, bandTop() + r.r, bandBot() - r.r);
    }
    if (r.dead) continue;
    const dx = r.x - hc.x;
    const dy = r.y - hc.y;
    const dd = Math.hypot(dx, dy);
    if (canHit && dd < r.r * 0.85 + hc.r + slack - 2) {
      if (warp) {
        r.dead = true;
        smash(r.x, r.y);
        burst(r.x, r.y, [C.R3, C.R4, C.R2], 14, 160, 200, 2);
      } else hit("rock");
    } else if (dd < r.r + hc.r + 14) r.near = true;
    if (canHit && r.near && !r.done && dx < -r.r - 10) {
      r.done = true;
      nearMiss(hc.x, hc.y);
    }
  }
  rocks = rocks.filter((r) => r.x > camX - 60 && !r.dead);

  // sonde cacciatrici: avviso sul bordo, aggancio, lancio
  if (playing && !autopilot && dist > 400) {
    probeT -= dt;
    if (probeT <= 0) {
      const n = D() > 0.45 && rnd() < 0.4 ? rint(2, 3) : 1;
      for (let i = 0; i < n; i++) probes.push({ y: n > 1 ? lerp(bandTop() + 20, bandBot() - 16, i / (n - 1)) : P.y, t: -i * 0.3, phase: "warn", x: VW + 30, near: false, dead: false });
      probeT = rand(8, 12) - D() * 5;
    }
  }
  for (const r of probes) {
    r.t += dt;
    if (r.phase === "warn") {
      if (r.t > 0 && probes.length === 1) r.y = lerp(r.y, P.y, 1 - Math.exp(-dt * 3));
      if (r.t > 0 && Math.floor(r.t * 5) !== Math.floor((r.t - dt) * 5)) sfx.warn();
      if (r.t > 1.3) {
        r.phase = "lock";
        r.t = 0;
        sfx.lock();
      }
    } else if (r.phase === "lock") {
      if (r.t > 0.45) {
        r.phase = "fly";
        r.t = 0;
        sfx.launch();
      }
    } else {
      r.x -= (vx + 300) * dt;
      if (rnd() < 0.9) parts.push({ x: r.x + camX + 10, y: r.y + rand(-1, 1), vx: rand(20, 80), vy: rand(-20, 20), life: 0.35, max: 0.35, color: pick(SPARK), size: 1, grav: 0, kind: "sq" });
      const dx = r.x - P.x;
      const dy = r.y - hc.y;
      if (canHit && !r.dead && Math.abs(dx) < hc.r + 8 && Math.abs(dy) < hc.r + 2 + slack) {
        if (warp) {
          r.dead = true;
          smash(r.x + camX, r.y);
        } else hit("boom");
      }
      if (Math.abs(dx) < 24 && Math.abs(dy) < hc.r + 18) r.near = true;
      if (canHit && r.near && !r.dead && dx < -24) {
        r.near = false;
        r.dead = true;
        nearMiss(hc.x, hc.y);
      }
    }
  }
  probes = probes.filter((r) => r.x > -40 && !(r.dead && r.x > P.x));

  // raggi a tutto schermo: avviso, carica, fuoco
  if (playing && !autopilot && dist > 1200) {
    beamT -= dt;
    if (beamT <= 0 && !beams.length) {
      const H = bandBot() - bandTop();
      const lanes = [0.12, 0.37, 0.63, 0.88].map((f) => Math.round(bandTop() + H * f));
      const k = D() > 0.5 && rnd() < 0.5 ? 2 : rnd() < 0.7 ? 1 : 0;
      const skip = new Set<number>();
      while (skip.size < 4 - (k + 1)) skip.add(rint(0, 3));
      let chosen = lanes.filter((_, i) => !skip.has(i));
      if (k === 0) chosen = [Math.round(clamp(P.y, bandTop() + 10, bandBot() - 10))];
      for (const y of chosen) beams.push({ y, t: 0, phase: "warn", near: false });
      beamT = rand(14, 20) - D() * 9;
    }
  }
  let firing = false;
  for (const b of beams) {
    b.t += dt;
    if (b.phase === "warn" && b.t > 1.5) {
      b.phase = "charge";
      b.t = 0;
      sfx.charge();
    } else if (b.phase === "charge" && b.t > 0.4) {
      b.phase = "fire";
      b.t = 0;
      sfx.fire();
      shake = Math.max(shake, 0.12);
    } else if (b.phase === "fire") {
      firing = true;
      if (b.t > 0.9) {
        b.phase = "off";
        b.t = 0;
      }
      const dy = Math.abs(b.y - hc.y);
      if (canHit && dy < hc.r + 1 + slack) {
        if (!warp) hit("zap");
      } else if (dy < hc.r + 16) b.near = true;
      if (rnd() < 0.6) parts.push({ x: camX + rand(0, VW), y: b.y + rand(-2, 2), vx: rand(-60, 60), vy: rand(-80, 80), life: 0.3, max: 0.3, color: pick(SPARK), size: 1, grav: 0, kind: "sq" });
    } else if (b.phase === "off" && b.t > 0.35) b.t = 99;
  }
  if (beams.some((b) => b.phase === "off" && b.t > 90)) {
    if (canHit && beams.some((b) => b.near)) nearMiss(hc.x, hc.y);
    beams = beams.filter((b) => !(b.phase === "off"));
  }
  if (playing) beam(firing);

  // cristalli (calamita, UFO e razzo attirano)
  const mag = P.magnet > 0 ? 120 : P.mount === "ufo" ? 70 : P.mount === "warp" ? 60 : 0;
  for (const c of gems) {
    if (c.taken) continue;
    const dx = hc.x - c.x;
    const dy = hc.y - c.y;
    const d2 = dx * dx + dy * dy;
    if (mag && d2 < mag * mag && state === "play") c.magnet = true;
    if (c.magnet) {
      const d = Math.sqrt(d2) || 1;
      c.x += (dx / d) * 420 * dt + vx * dt * 0.8;
      c.y += (dy / d) * 420 * dt;
    }
    if (state !== "dying" && d2 < (hc.r + 7) * (hc.r + 7)) {
      c.taken = true;
      if (autopilot) continue;
      const v = (c.big ? 5 : 1) * mult;
      gemsTotal += c.big ? 5 : 1;
      pts += v * 5;
      sfx.gem(c.big);
      parts.push({ x: c.x, y: c.y, vx: 0, vy: -20, life: 0.22, max: 0.22, color: C.W, size: 5, grav: 0, kind: "plus" });
      if (c.big) popup(c.x, c.y - 10, `+${v * 5}`, C.M6);
    }
  }
  gems = gems.filter((c) => !c.taken && c.x > camX - 30);

  for (const b of pods) {
    if (b.taken) continue;
    if (Math.abs(b.x - hc.x) < hc.r + 9 && Math.abs(b.y - hc.y) < hc.r + 9 && state === "play" && !autopilot) {
      b.taken = true;
      givePod();
    }
  }
  pods = pods.filter((b) => !b.taken && b.x > camX - 30);

  // anelli: dentro alza il moltiplicatore, fuori lo azzera
  for (const r of rings) {
    if (r.state !== "wait" || !playing || autopilot) continue;
    if (hc.x >= r.x) {
      if (Math.abs(hc.y - r.y) < 19) {
        r.state = "done";
        streak++;
        stat.bestStreak = Math.max(stat.bestStreak, streak);
        mult = Math.min(9, mult + 1);
        pts += 50 * mult;
        sfx.ring(mult);
        burst(r.x, r.y, [C.F6, C.F7, C.N4, C.W], 28, 170, 40, 1, "plus");
        popup(r.x, r.y - 34, `GETTONI X${mult}`, C.F6, true);
        flash = 0.08;
        flashColor = C.F7;
      } else {
        r.state = "missed";
        if (mult > 1) {
          popup(r.x, r.y - 34, "CERCHIO MANCATO", C.F4);
          sfx.ringMiss();
        }
        mult = 1;
        streak = 0;
      }
    }
  }
  rings = rings.filter((r) => r.x > camX - 60);

  checkMissions();
  updateFx(dt);
}

function arcOn(l: Gate) {
  // >0 acceso, <0 sta per accendersi (scintille), 0 spento
  const t = (((clock + l.phase) % l.period) + l.period) % l.period;
  if (t < l.on) return 1;
  if (t > l.period - 0.45) return -1;
  return 0;
}

function autoHold() {
  // pilota automatico per il titolo: ondeggia
  const target = lerp(bandTop() + 50, FLOOR - 40, 0.5 + 0.45 * Math.sin(clock * 0.8));
  return P.y > target;
}

function nearMiss(x: number, y: number) {
  pts += 10;
  stat.near++;
  sfx.nearMiss();
  popup(x, y - 22, pick(NEAR_WORDS), C.B4);
}

function updatePlayer(dt: number, h: boolean, edge: boolean, vx: number) {
  P.inv = Math.max(0, P.inv - dt);
  if (P.magnet > 0) P.magnet -= dt;
  if (P.mount !== "none") {
    P.mountT -= dt;
    if (P.mountT <= 0) {
      if (P.mount === "ufo") {
        sfx.pop();
        burst(P.x + camX, P.y, [C.G4, C.G5, C.T4], 24, 140, 200);
        setUfo(false);
        P.vy = -150;
      } else burst(P.x + camX, P.y, SPARK, 20, 120, 100);
      P.mount = "none";
      P.inv = 1;
    }
  }
  let grav = 1100;
  let up = 1550;
  let maxUp = 330;
  let maxDown = 420;
  let bottom = 13;
  let top = 17;
  if (P.mount === "ufo") {
    grav = 430;
    maxDown = 170;
    bottom = 14;
    top = 20;
    if (edge) {
      P.vy = -220;
      sfx.hop();
      for (let i = 0; i < 8; i++) parts.push({ x: P.x + camX + rand(-6, 6), y: P.y + 12, vx: rand(-40, 40), vy: rand(40, 100), life: 0.35, max: 0.35, color: pick([C.T4, C.T5, C.W]), size: 1, grav: 0, kind: "sq" });
    }
  }
  if (P.mount === "warp") bottom = 9;
  const thrusting = h && P.mount !== "ufo";
  if (thrusting) P.vy -= up * dt;
  P.vy += grav * dt * (thrusting ? 0.4 : 1);
  P.vy = clamp(P.vy, -maxUp, maxDown);
  P.y += P.vy * dt;
  const wasGround = P.ground;
  P.ground = false;
  if (P.y > FLOOR - bottom) {
    if (!wasGround && P.vy > 150) {
      sfx.thud();
      for (let i = 0; i < 10; i++) parts.push({ x: P.x + camX + rand(-8, 8), y: FLOOR - 1, vx: rand(-100, 40), vy: rand(-60, -10), life: 0.4, max: 0.4, color: pick([C.G5, C.G4, C.S6]), size: 1, grav: 200, kind: "sq" });
    }
    P.y = FLOOR - bottom;
    P.vy = 0;
    P.ground = true;
  }
  if (P.y < CEIL + top) {
    P.y = CEIL + top;
    P.vy = Math.max(P.vy, 0);
  }
  if (state === "play" && !autopilot) {
    if (thrusting !== wasHeld) {
      thrust(thrusting, P.mount === "warp" ? 1.4 : 1);
      if (!thrusting) for (let i = 0; i < 3; i++) parts.push({ x: P.x + camX - 9, y: P.y + 10, vx: rand(-50, -10), vy: rand(-10, 10), life: 0.6, max: 0.6, color: pick([C.G4, C.G3]), size: 2, grav: -20, kind: "smoke" });
    }
    wasHeld = thrusting;
    const m = (vx * dt) / 10;
    if (P.ground && P.mount === "none") {
      stat.groundRun += m;
      stat.ground = Math.max(stat.ground, stat.groundRun);
      stat.airRun = 0;
    } else {
      stat.groundRun = 0;
      stat.airRun += m;
      stat.air = Math.max(stat.air, stat.airRun);
    }
  }
  P.thrusting = thrusting;
  // passi a terra
  if (P.ground && P.mount === "none") {
    const before = Math.floor(P.runT);
    P.runT += dt * (8 + speed / 40);
    if (Math.floor(P.runT) !== before && Math.floor(P.runT) % 2 === 0 && state === "play") sfx.step(Math.floor(P.runT / 2) % 2);
  }

  // scintille dal jetpack
  const wx = P.x + camX;
  if (P.mount === "none" && thrusting) {
    for (let i = 0; i < 2; i++) parts.push({ x: wx - 9 + rand(-1, 1), y: P.y + 22, vx: rand(-70, -20), vy: rand(80, 180), life: rand(0.15, 0.35), max: 0.35, color: pick(SPARK), size: 1, grav: 100, kind: "sq" });
    if (rnd() < 0.2) parts.push({ x: wx - 9, y: P.y + 24, vx: rand(-80, -40), vy: rand(20, 60), life: 0.7, max: 0.7, color: pick([C.G3, C.G4]), size: rint(2, 3), grav: -30, kind: "smoke" });
  } else if (P.mount === "warp") {
    for (let i = 0; i < 3; i++) parts.push({ x: wx - 22, y: P.y + 6 + rand(-3, 3), vx: rand(-200, -80), vy: rand(-20, 20), life: 0.3, max: 0.3, color: pick(SPARK), size: rint(1, 2), grav: 0, kind: "sq" });
  }
  if (P.ground && P.mount === "none" && rnd() < 0.3) parts.push({ x: wx - 4, y: FLOOR - 1, vx: rand(-120, -40), vy: rand(-50, -10), life: 0.25, max: 0.25, color: C.G5, size: 1, grav: 300, kind: "sq" });
}

function updateDying(dt: number) {
  P.dyingT += dt;
  P.vy += 900 * dt;
  P.y += P.vy * dt;
  P.rot += P.spin * dt;
  if (P.y > FLOOR - 12) {
    P.y = FLOOR - 12;
    if (Math.abs(P.vy) > 100) {
      P.vy = -P.vy * 0.45;
      P.spin *= 0.6;
      sfx.thud();
      shake = Math.max(shake, 0.15);
      burst(P.x + camX, FLOOR - 2, [C.G5, C.G4], 10, 90, 300, 1);
    } else {
      P.vy = 0;
      P.spin = 0;
      P.rot = Math.round(P.rot / (Math.PI / 2)) * (Math.PI / 2);
    }
    P.ground = true;
    if (rnd() < 0.5 && P.dvx > 20) parts.push({ x: P.x + camX, y: FLOOR - 1, vx: rand(-60, 0), vy: rand(-60, -20), life: 0.3, max: 0.3, color: C.F6, size: 1, grav: 300, kind: "sq" });
  } else P.ground = false;
  if (P.dvx <= 0 && P.ground && P.dyingT > 1) {
    P.dyingT = -99;
    setTimeout(gameOver, 500);
  }
}

function updateFx(dt: number) {
  shake = Math.max(0, shake - dt);
  flash = Math.max(0, flash - dt);
  for (const p of parts) {
    p.life -= dt;
    p.vy += p.grav * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
  parts = parts.filter((p) => p.life > 0);
  if (parts.length > 900) parts.splice(0, parts.length - 900);
  for (const b of booms) b.t += dt;
  booms = booms.filter((b) => b.t < 0.5);
  for (const p of popups) p.t += dt;
  popups = popups.filter((p) => p.t < 1.4);
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

// ---------- disegno: testo ----------
type TOpts = { scale?: number; align?: "left" | "center" | "right"; outline?: Col | null; shadow?: Col | null; rows?: Col[] };
function txt(s: string, x: number, y: number, color: Col, o: TOpts = {}) {
  // testo vettoriale (Lilita One) con contorno spesso e ombra, come una volta il font bitmap: y è il bordo alto
  const sc = o.scale ?? 1;
  const px = fontPx(sc);
  g.save();
  g.font = `${px}px ${FONT}`;
  g.textBaseline = "top";
  g.textAlign = o.align ?? "left";
  g.lineJoin = "round";
  const yy = y - px * 0.1;
  const w = g.measureText(s).width;
  if (o.shadow) {
    g.fillStyle = o.shadow;
    g.fillText(s, x, yy + px * 0.16);
  }
  if (o.outline !== null) {
    g.strokeStyle = o.outline ?? OUTLINE;
    g.lineWidth = Math.max(2.2, px * 0.24);
    g.strokeText(s, x, yy);
  }
  if (o.rows) {
    const gr = g.createLinearGradient(0, yy + px * 0.15, 0, yy + px * 0.85);
    o.rows.forEach((c, i) => gr.addColorStop(i / Math.max(1, o.rows!.length - 1), c));
    g.fillStyle = gr;
  } else g.fillStyle = color;
  g.fillText(s, x, yy);
  g.restore();
  return Math.ceil(w);
}
function waveTxt(s: string, cx: number, y: number, colors: Col[], scale = 2, wave = 2) {
  const w = textWidth(s, scale);
  let x = cx - w / 2;
  let i = 0;
  for (const ch of s) {
    const cw = textWidth(ch, scale) + scale * 0.6;
    txt(ch, x, y + Math.round(Math.sin(clock * 6 + i * 0.7) * wave), colors[i % colors.length], { scale });
    x += cw;
    i++;
  }
}
// velo retinato al posto della trasparenza
function veil(density: 1 | 2 | 3, x = 0, y = 0, w = VW, h = VH) {
  g.fillStyle = checker(g, C.VOID, density);
  g.fillRect(x, y, w, h);
}

// ---------- disegno: mondo ----------
const SKY_FILL = "#2a1233";
function space(bi: number, x0: number, x1: number) {
  g.save();
  g.beginPath();
  g.rect(x0, 0, x1 - x0, VH);
  g.clip();
  if (!ready(A.bg[bi])) {
    g.fillStyle = SKY_FILL;
    g.fillRect(x0, 0, x1 - x0, VH);
  }
  // il panorama del settore copre tutta l'altezza, scorre piano e si ripete specchiato
  strip(g, A.bg[bi], camX * 0.05, 0, Math.max(VH, ((VW * 0.75) * 9) / 16), x0, x1, true, "rgba(40,20,30,0.14)");
  // stelline che brillano davanti al panorama
  for (let i = 0; i < (bi === 4 ? 14 : 0); i++) {
    const sx = (((hash(i * 7.7) * VW * 1.3 - camX * 0.08) % (VW + 20)) + VW + 20) % (VW + 20) - 10;
    const sy = CEIL + hash(i * 3.3) * (FLOOR - CEIL);
    const ph = Math.sin(clock * (1.5 + hash(i) * 3) + i * 2);
    if (ph < 0.3 || sx < x0 || sx > x1) continue;
    const r = 1.5 + ph * 2;
    g.fillStyle = "rgba(255,244,214,0.9)";
    g.beginPath();
    g.moveTo(sx - r, sy);
    g.quadraticCurveTo(sx, sy, sx, sy - r);
    g.quadraticCurveTo(sx, sy, sx + r, sy);
    g.quadraticCurveTo(sx, sy, sx, sy + r);
    g.quadraticCurveTo(sx, sy, sx - r, sy);
    g.fill();
  }
  g.restore();
}
function station() {
  // soffitto e pavimento della stazione, uguali in tutti i settori: il bordo è il limite della fascia di volo
  // sopra il soffitto (in verticale c'è spazio in più) resta il panorama del settore
  const hc = 42;
  strip(g, A.ceil, camX, CEIL - hc + 2, hc, 0, VW, true);
  const hf = 40;
  g.fillStyle = "#4a2a18";
  g.fillRect(0, FLOOR + hf - 6, VW, VH - FLOOR);
  strip(g, A.floor, camX, FLOOR - 3, hf, 0, VW, true);
}
function drawBackdrop() {
  const zi = zoneIdx((camX + VW) / 10);
  const cur = biomeOf(zi);
  const prev = biomeOf(zi - 1);
  const start = zi * ZONE_PX;
  const bx = start - camX; // confine sul suolo, in pixel dello schermo
  const sx = Math.round(VW + (bx - VW) * 0.75); // lo spazio lontano cambia più piano
  if (zi > 0 && sx > 0) {
    space(prev, 0, sx);
    space(cur, sx, VW);
    // cucitura morbida fra i due panorami
    const gr = g.createLinearGradient(sx - 24, 0, sx + 24, 0);
    gr.addColorStop(0, "rgba(42,18,51,0)");
    gr.addColorStop(0.5, "rgba(42,18,51,0.85)");
    gr.addColorStop(1, "rgba(42,18,51,0)");
    g.fillStyle = gr;
    g.fillRect(sx - 24, 0, 48, VH);
  } else space(cur, 0, VW);
  // portale del settore: una tenda di luce fra soffitto e pavimento
  const gx = bx;
  if (zi > 0 && gx > -30 && gx < VW + 30) {
    const col = BIOMES[cur].line;
    const n = parseInt(col.slice(1), 16);
    const rgb = `${n >> 16},${(n >> 8) & 255},${n & 255}`;
    const gr = g.createLinearGradient(gx - 14, 0, gx + 14, 0);
    gr.addColorStop(0, `rgba(${rgb},0)`);
    gr.addColorStop(0.5, `rgba(${rgb},${0.45 + Math.sin(clock * 8) * 0.1})`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr;
    g.fillRect(gx - 14, CEIL, 28, FLOOR - CEIL);
  }
  station();
}

// linea luminosa a strati (laser, archi, raggi)
function glow(pts: readonly (readonly [number, number])[], layers: readonly (readonly [string, number])[]) {
  g.save();
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const [c, w] of layers) {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  }
  g.restore();
}
const LASER = [["rgba(255,70,50,0.22)", 17], ["rgba(255,80,40,0.5)", 9], ["#ff5a2a", 5]] as const;
const ARC = [["rgba(60,220,230,0.25)", 12], ["rgba(120,240,240,0.6)", 5.5], ["#c8fff6", 2.4]] as const;

function drawGates() {
  for (const l of gates) {
    if (l.dead) continue;
    const cx = l.x - camX;
    if (cx < -100 || cx > VW + 100) continue;
    const ca = Math.cos(l.ang);
    const sa = Math.sin(l.ang);
    const ax = cx - (ca * l.len) / 2;
    const ay = l.y - (sa * l.len) / 2;
    const bx = cx + (ca * l.len) / 2;
    const by = l.y + (sa * l.len) / 2;
    if (!l.arc) {
      // laser: alone rosso, anima bianca che sfarfalla, puntatori laser ai due capi
      glow([[ax, ay], [bx, by]], [...LASER, [Math.floor(clock * 30) % 2 ? "#ffffff" : "#ffe9a8", 2.2]]);
      for (const [ex, ey] of [[ax, ay], [bx, by]]) put(g, A.node, ex, ey, 18);
      continue;
    }
    // arco elettrico a intermittenza
    const st = arcOn(l);
    if (st > 0) {
      const segs = Math.max(3, Math.floor(l.len / 9));
      for (let k = 0; k < 2; k++) {
        const pts: [number, number][] = [[ax, ay]];
        for (let i = 1; i <= segs; i++) {
          const t = i / segs;
          const j = i === segs ? 0 : (hash(Math.floor(clock * 20) + i * 7 + k * 31 + l.x) - 0.5) * 10;
          pts.push([ax + (bx - ax) * t - sa * j, ay + (by - ay) * t + ca * j]);
        }
        glow(pts, k === 0 ? ARC : [["rgba(150,250,240,0.7)", 1.4]]);
      }
    } else if (st < 0) {
      // sta per accendersi: linea tratteggiata che lampeggia
      g.save();
      g.setLineDash([3, 4]);
      g.strokeStyle = Math.floor(clock * 16) % 2 ? "rgba(120,240,240,0.8)" : "rgba(60,160,170,0.6)";
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      g.stroke();
      g.restore();
    }
    const on = st > 0 || (st < 0 && Math.floor(clock * 16) % 2 === 0);
    for (const [ex, ey, end] of [[ax, ay, -1], [bx, by, 1]] as const) {
      if (l.anchor && end === l.anchor) {
        // l'estremo attaccato al suolo o al soffitto è una bobina (tiragraffi elettrico)
        put(g, A.coil, ex, ey, 28, { ay: 0.12, flipY: l.anchor === -1 });
      } else {
        if (on) {
          const rg = g.createRadialGradient(ex, ey, 0, ex, ey, 12);
          rg.addColorStop(0, "rgba(160,255,245,0.7)");
          rg.addColorStop(1, "rgba(160,255,245,0)");
          g.fillStyle = rg;
          g.fillRect(ex - 12, ey - 12, 24, 24);
        }
        put(g, A.node, ex, ey, 13);
      }
    }
  }
}

function drawRocks() {
  for (const r of rocks) {
    const x = r.x - camX;
    if (x < -40 || x > VW + 40) continue;
    put(g, A.rocks[r.size], x, r.y, r.r * 2.5, { rot: r.rot });
  }
}

function warnSign(x: number, y: number, col: string) {
  g.save();
  g.lineJoin = "round";
  g.beginPath();
  g.moveTo(x, y - 8);
  g.lineTo(x + 8, y + 6);
  g.lineTo(x - 8, y + 6);
  g.closePath();
  g.fillStyle = col;
  g.strokeStyle = OUTLINE;
  g.lineWidth = 2.5;
  g.stroke();
  g.fill();
  g.restore();
  txt("!", x, y - 4, OUTLINE, { align: "center", outline: null });
}

function drawProbes() {
  for (const r of probes) {
    if (r.phase === "warn" || r.phase === "lock") {
      if (r.t < 0) continue;
      // segnale sul bordo destro: triangolo con il punto esclamativo
      const blink = r.phase === "lock" ? Math.floor(clock * 16) % 2 : Math.floor(clock * 6) % 2;
      const col = r.phase === "lock" ? (blink ? C.F3 : C.F6) : blink ? C.F6 : C.F4;
      warnSign(VW - 16, r.y, col);
      if (r.phase === "lock") {
        g.fillStyle = "rgba(255,80,50,0.35)";
        g.fillRect(0, r.y - 0.5, VW - 28, 1);
      }
      continue;
    }
    if (r.dead && r.x > P.x) continue;
    // robot aspirapolvere cacciatore
    put(g, A.vacuum, r.x + 1, r.y + Math.sin(clock * 20) * 0.6, 21);
  }
}

function drawBeams() {
  for (const b of beams) {
    const slide = b.phase === "warn" ? clamp(b.t / 0.25, 0, 1) : b.phase === "off" ? 1 - clamp(b.t / 0.3, 0, 1) : 1;
    const ex = lerp(-26, 0, slide);
    const y = b.y;
    if (b.phase === "warn") {
      if (Math.floor(clock * 8) % 2) {
        g.save();
        g.setLineDash([4, 4]);
        g.strokeStyle = "rgba(255,90,50,0.8)";
        g.lineWidth = 1.2;
        g.beginPath();
        g.moveTo(22, y);
        g.lineTo(VW - 22, y);
        g.stroke();
        g.restore();
      }
    } else if (b.phase === "charge") {
      const k = b.t / 0.4;
      g.fillStyle = "rgba(255,80,40,0.3)";
      g.fillRect(20, y - k * 5, VW - 40, k * 10 + 1);
      glow([[20, y], [VW - 20, y]], [["#ffb060", 1.2]]);
    } else if (b.phase === "fire") {
      const w = b.t < 0.05 ? 9 : 6 + (Math.floor(clock * 30) % 2);
      const gr = g.createLinearGradient(0, y - w - 6, 0, y + w + 6);
      gr.addColorStop(0, "rgba(255,60,40,0)");
      gr.addColorStop(0.25, "rgba(255,80,40,0.75)");
      gr.addColorStop(0.42, "#ffc060");
      gr.addColorStop(0.5, "#ffffff");
      gr.addColorStop(0.58, "#ffc060");
      gr.addColorStop(0.75, "rgba(255,80,40,0.75)");
      gr.addColorStop(1, "rgba(255,60,40,0)");
      g.fillStyle = gr;
      g.fillRect(0, y - w - 6, VW, w * 2 + 12);
    }
    // cannoni a puntatore laser ai due bordi
    put(g, A.cannon, ex + 12, y, 17);
    put(g, A.cannon, VW - ex - 12, y, 17, { flip: true });
  }
}

function drawGems() {
  for (const c of gems) {
    const x = c.x - camX;
    if (x < -10 || x > VW + 10) continue;
    const y = c.y + Math.sin(clock * 4 + c.x * 0.05) * 1.5;
    if (c.big) {
      put(g, A.gem, x, y, 15, { rot: Math.sin(clock * 3 + c.x) * 0.15 });
      continue;
    }
    const sp = Math.cos(clock * 5 + c.x * 0.03);
    put(g, A.coin[0], x, y, 13, { sx: Math.max(0.18, Math.abs(sp)) });
  }
}
function drawRings(front: boolean) {
  for (const r of rings) {
    const x = r.x - camX;
    if (x < -20 || x > VW + 20) continue;
    const done = r.state === "done";
    // collare d'oro col campanello: metà sinistra dietro al gatto, metà destra davanti
    g.save();
    if (done) g.globalAlpha = 0.4;
    putHalf(g, A.collar, x, r.y + 2, 24, 54, front);
    g.restore();
    if (!front && r.state === "wait" && state === "play") {
      // freccette che invitano a entrare
      const ax = x - 22 - (Math.floor(clock * 8) % 4);
      g.fillStyle = C.F6;
      for (let k = 0; k < 3; k++) g.fillRect(ax + k * 1.5, r.y - 3 + k * 1.5, 1.5, 7 - 3 * k);
    }
  }
}
function drawPods() {
  for (const b of pods) {
    const x = b.x - camX;
    const y = b.y + Math.sin(clock * 3) * 3;
    if (x < -20 || x > VW + 20) continue;
    const rg = g.createRadialGradient(x, y, 0, x, y, 20);
    rg.addColorStop(0, "rgba(255,200,90,0.6)");
    rg.addColorStop(1, "rgba(255,120,60,0)");
    g.fillStyle = rg;
    g.fillRect(x - 20, y - 20, 40, 40);
    put(g, A.pod, x, y, 22, { rot: Math.sin(clock * 2.5) * 0.25 });
  }
}

// il gatto: tutte le pose alla stessa scala (alto 40 in corsa)
const CAT_H = 44;
const catK = () => (ready(A.run[0]) ? CAT_H / A.run[0].naturalHeight : 0.2);
function catAt(img: Img, x: number, y: number, o: { ax?: number; ay?: number; rot?: number; flip?: boolean } = {}) {
  if (!ready(img)) return;
  put(g, img, x, y, img.naturalHeight * catK(), o);
}
function flameAt(x: number, y: number, big: boolean, rot = 0) {
  const f = big ? A.flame[1 + (Math.floor(clock * 24) % 2)] : A.flame[0];
  const h = (big ? 20 : 11) * (0.9 + Math.sin(clock * 60) * 0.1);
  put(g, f, x, y, h, { ax: 0.5, ay: 0.08, rot });
}
function drawCat(img: Img, x: number, y: number) {
  catAt(img, x, y);
}

function drawPlayer() {
  if (state === "over" || COVER) return;
  const blink = P.inv > 0 && Math.floor(clock * 14) % 2 === 0;
  const x = P.x;
  const y = P.y;
  if (state === "dying") {
    // rotola, poi resta steso a pancia in giù
    if (P.ground && P.vy === 0) catAt(A.dead, x, FLOOR + 1, { ay: 1 });
    else catAt(A.fall, x, y, { rot: P.rot });
    return;
  }
  if (P.mount === "ufo") {
    // scatola di cartone volante, il gatto ci sta dentro e spunta col casco
    const bob = Math.sin(clock * 3) * 1.5;
    // canoa volante: il totem seduto dentro, lo scafo davanti
    if (!blink) {
      catAt(A.fly, x + 4, y - 10 + bob);
      put(g, A.box, x, y + 2 + bob, 36);
    }
    g.fillStyle = "rgba(90,230,220,0.25)";
    g.beginPath();
    g.moveTo(x - 4, y + 14 + bob);
    g.lineTo(x + 4, y + 14 + bob);
    g.lineTo(x + 8, y + 22 + bob);
    g.lineTo(x - 8, y + 22 + bob);
    g.fill();
    return;
  }
  if (P.mount === "warp") {
    // pesce-razzo dell'iperspazio, il gatto in sella
    // aquila del tuono: ali che battono, il totem in sella
    const flap = 1 + Math.sin(clock * 18) * 0.08;
    put(g, A.fish, x, y + 6, 34 * flap);
    catAt(A.fly, x - 2, y - 12);
    // linee di velocità
    g.fillStyle = "rgba(255,244,220,0.8)";
    for (let i = 0; i < 12; i++) {
      const ly = CEIL + Math.floor(hash(i + Math.floor(clock * 24) * 13) * (FLOOR - CEIL));
      const lx = Math.floor(hash(i * 3 + Math.floor(clock * 24)) * VW);
      g.fillRect(lx, ly, 16 + Math.floor(hash(i) * 30), 1);
    }
    return;
  }
  if (blink) return;
  const K = catK();
  let img: Img;
  if (P.ground) img = A.run[Math.floor(P.runT) % 4];
  else if (P.vy > 140) img = A.fall;
  else img = P.thrusting ? A.up : A.fly;
  // fiamma dal fondo della scatoletta-jetpack (dietro, a sinistra del gatto)
  const cw = ready(img) ? img.naturalWidth * K : 34;
  if (!P.ground) flameAt(x - cw * 0.3, y + 10, P.thrusting);
  if (P.ground) catAt(img, x, y + 15, { ay: 1 });
  else catAt(img, x, y, { rot: clamp(P.vy / 900, -0.12, 0.18) });
  if (P.shield) {
    // cerchio di piume che gira attorno al totem
    put(g, A.shield, x, y, 52, { rot: clock * 2.5, alpha: 0.9 });
    put(g, A.yarn, x + Math.cos(clock * 3) * 24, y + Math.sin(clock * 3) * 24, 12, { rot: clock * 3 + 1.6 });
  }
  if (P.magnet > 0) {
    g.strokeStyle = `rgba(240,122,184,${0.35 + Math.sin(clock * 10) * 0.2})`;
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(x, y, 22 + ((clock * 30) % 10), 0, Math.PI * 2);
    g.stroke();
  }
}

function drawBoom(x: number, y: number, t: number) {
  // esplosione cartoon: palla di fuoco che si gonfia e sbuffi di fumo
  const k = clamp(t / 0.5, 0, 1);
  const R = 6 + Math.sqrt(k) * 18;
  g.save();
  g.globalAlpha = 1 - k * k;
  for (let i = 0; i < 6; i++) {
    const a = i * 1.05 + 0.3;
    const d = R * 0.6 * Math.sqrt(k);
    g.fillStyle = k > 0.45 ? "#6a4060" : "#ff8a3a";
    g.beginPath();
    g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d - k * 6, R * 0.45, 0, Math.PI * 2);
    g.fill();
  }
  const rg = g.createRadialGradient(x, y, 0, x, y, R);
  rg.addColorStop(0, "#fff4b4");
  rg.addColorStop(0.4, "#ffd65c");
  rg.addColorStop(0.8, "#ff7a2a");
  rg.addColorStop(1, "rgba(200,50,40,0)");
  g.fillStyle = rg;
  g.beginPath();
  g.arc(x, y, R * (1 - k * 0.5), 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function drawFx() {
  for (const p of parts) {
    const x = p.x - camX;
    const y = p.y;
    if (x < -10 || x > VW + 10) continue;
    const a = clamp(p.life / p.max, 0, 1);
    if (p.kind === "smoke") {
      const s = Math.max(1, p.size * (1.6 - a));
      g.fillStyle = checker(g, p.color, a > 0.5 ? 2 : 1);
      g.beginPath();
      g.arc(x, y, s, 0, Math.PI * 2);
      g.fill();
      continue;
    }
    g.fillStyle = a < 0.3 && p.kind === "spark" ? C.F4 : p.color;
    if (p.kind === "plus") {
      const s = Math.max(1, p.size * a);
      g.fillRect(x - s, y - 0.5, s * 2 + 1, 1);
      g.fillRect(x - 0.5, y - s, 1, s * 2 + 1);
    } else if (p.kind === "spark") {
      const sp = Math.hypot(p.vx, p.vy) || 1;
      const len = Math.min(4, sp / 50);
      g.save();
      g.strokeStyle = g.fillStyle as string;
      g.lineWidth = 1.2;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - (p.vx / sp) * len, y - (p.vy / sp) * len);
      g.stroke();
      g.restore();
    } else g.fillRect(x, y, p.size * 1.3, p.size * 1.3);
  }
  for (const b of booms) drawBoom(b.x - camX, b.y, b.t);
  for (const p of popups) {
    const k = p.t / 1.4;
    const y = Math.max(CEIL + 4, p.y - k * 26);
    if (k > 0.75 && Math.floor(clock * 20) % 2) continue;
    const scale = p.big && p.t < 0.12 ? 2 : 1;
    const w = textWidth(p.text, scale) / 2 + 3;
    txt(p.text, clamp(p.x, w, VW - w), y, p.color, { align: "center", scale });
  }
}

// ---------- HUD ----------
function drawIcon(b: { x: number; y: number; w: number; h: number }, kind: "mute" | "pause") {
  g.fillStyle = C.S1;
  g.fillRect(b.x, b.y, b.w, b.h);
  g.fillStyle = C.S4;
  g.fillRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2);
  g.fillStyle = C.S2;
  g.fillRect(b.x + 2, b.y + 2, b.w - 3, b.h - 3);
  g.fillStyle = C.G6;
  const x = b.x + 4;
  const y = b.y + 4;
  if (kind === "pause") {
    g.fillRect(x + 1, y, 2, 7);
    g.fillRect(x + 5, y, 2, 7);
  } else {
    g.fillRect(x, y + 2, 2, 3);
    g.fillRect(x + 2, y + 1, 1, 5);
    g.fillRect(x + 3, y, 1, 7);
    if (isMuted()) {
      g.fillStyle = C.F4;
      for (let i = 0; i < 4; i++) {
        g.fillRect(x + 4 + i, y + 1 + i, 1, 1);
        g.fillRect(x + 7 - i, y + 1 + i, 1, 1);
      }
    } else {
      g.fillRect(x + 5, y + 2, 1, 3);
      g.fillRect(x + 7, y + 1, 1, 5);
    }
  }
}

function drawHud() {
  txt(String(score()), 6, 5, C.W, { scale: 2 });
  txt(`${Math.floor(dist)} M`, 6, 22, C.F6);
  // cristalli e moltiplicatore
  let x = 6 + textWidth(`${Math.floor(dist)} M`) + 10;
  put(g, A.coin[0], x + 5, 25, 11);
  x += 13;
  x += txt(String(gemsTotal), x, 22, C.T5) + 6;
  if (mult > 1) txt(`X${mult}`, x, 22, Math.floor(clock * 4) % 2 ? C.F6 : C.F7);
  drawIcon(btnPause(), "pause");
  drawIcon(btnMute(), "mute");
  // barre dei potenziamenti
  let by = 34;
  const bar = (label: string, t: number, max: number, col: Col) => {
    txt(label, 6, by, col);
    g.fillStyle = C.S1;
    g.fillRect(6, by + 10, 54, 5);
    g.fillStyle = C.S3;
    g.fillRect(7, by + 11, 52, 3);
    g.fillStyle = col;
    g.fillRect(7, by + 11, Math.round(52 * clamp(t / max, 0, 1)), 3);
    by += 19;
  };
  if (P.mount === "ufo") bar("CANOA", P.mountT, 14, C.T4);
  if (P.mount === "warp") bar("AQUILA", P.mountT, 4.5, C.F6);
  if (P.magnet > 0) bar("CALAMITA", P.magnet, 10, C.M5);
  if (P.shield) {
    txt("PIUME", 6, by, C.T5);
    by += 12;
  }
  // settore
  const cx = VW / 2;
  if (banner > 0 && state === "play") {
    const a = Math.min(banner, 3.5 - banner);
    if (a > 0.05 || Math.floor(clock * 20) % 2) {
      const y = Math.round(CEIL + (FLOOR - CEIL) * 0.18);
      txt(bannerSub, cx, y, C.F6, { align: "center" });
      const sc = textWidth(bannerText, 2) < VW - 20 ? 2 : 1;
      waveTxt(bannerText, cx, y + 12, [C.W, C.G6], sc, 1);
    }
  }
  // missioni all'inizio della corsa
  if (state === "play" && dist < 160) {
    const y0 = Math.round(CEIL + (FLOOR - CEIL) * 0.18) + 40;
    txt("MISSIONI", cx, y0, C.M5, { align: "center" });
    missions.forEach((m, i) => txt(`${m.done ? "✓" : "•"} ${m.text}`, cx, y0 + 12 + i * 11, m.done ? C.N4 : C.G6, { align: "center" }));
    if (Math.floor(clock * 2.5) % 2) txt(isTouch ? "TIENI PREMUTO PER VOLARE" : "TIENI PREMUTO SPAZIO PER VOLARE", cx, y0 + 52, C.W, { align: "center" });
  } else if (state === "play" && mult === 1 && stat.bestStreak === 0 && rings.some((r) => r.state === "wait" && r.x - camX < VW && r.x - camX > P.x)) {
    txt("PASSA NEI CERCHI DI PIUME", cx, CEIL + 8, C.F6, { align: "center" });
  }
}

// ---------- schermate ----------
const LOGO_ROWS = [C.F7, C.F6, C.F6, C.F5, C.F5, C.F4, C.F3];
const logoW = (scale: number) => [..."TOTEM TURBO"].reduce((w, ch) => w + textWidth(ch, scale) + scale, -scale);
function drawLogo(cx: number, y: number, scale: number) {
  const s = "TOTEM TURBO";
  const w = logoW(scale);
  let x = cx - w / 2;
  let i = 0;
  for (const ch of s) {
    const dy = Math.round(Math.sin(clock * 4 + i * 0.6) * scale * 0.5);
    txt(ch, x, y + dy, C.F6, { scale, rows: LOGO_ROWS, shadow: C.M2 });
    x += textWidth(ch, scale) + scale;
    i++;
  }
  return y + 7 * scale + scale * 2;
}

function drawTitle() {
  veil(2);
  const cx = VW / 2;
  const scale = VW >= 330 ? 4 : 3;
  let y = Math.round(Math.max(8, CEIL - 14));
  txt("VIDEOGIOCHI DELLA MIA INFANZIA", cx, y, C.S6, { align: "center" });
  y += 16;
  const logoY = y;
  y = drawLogo(cx, y, scale) + 6;
  // il gatto che svolazza col suo jetpack, ingrandito, a destra del logo
  const bx = Math.round(cx + logoW(scale) / 2 + 34);
  const by = Math.round(logoY + 26 + Math.sin(clock * 3) * 3);
  if (bx + 36 < VW) {
    g.save();
    g.translate(bx, by);
    g.scale(1.6, 1.6);
    flameAt(-11, 10, true);
    catAt(A.up, 0, 0);
    g.restore();
  }
  txt("UN TOTEM, UN RAZZO, CINQUE TAPPE", cx, y, C.T4, { align: "center" });
  y += 16;
  const lines = [isTouch ? "TIENI PREMUTO: SI SALE" : "TIENI PREMUTO SPAZIO: SI SALE", "CERCHI DI PIUME = GETTONI X2, X3...", "SCHIVA FULMINI, PIGNE E MASSI"];
  lines.forEach((l, i) => txt(l, cx, y + i * 11, C.G6, { align: "center" }));
  y += lines.length * 11 + 4;
  if (best > 0) {
    txt(`RECORD ${best}`, cx, y, C.F6, { align: "center" });
    y += 13;
  }
  placeForm(y + 2);
}

function drawOver() {
  veil(3);
  const cx = VW / 2;
  let y = Math.round(Math.max(8, VH / 2 - 132));
  txt(overLine, cx, y, C.F4, { align: "center" });
  y += 13;
  waveTxt("FINE CORSA", cx, y, [C.W, C.F6], 2, 1);
  y += 24;
  const sc = score();
  const rows: [string, string][] = [
    ["PUNTI", String(sc)],
    ["METRI", String(Math.floor(dist))],
    ["GETTONI", String(gemsTotal)],
    ["CERCHI DI FILA", String(stat.bestStreak)],
    ["RECORD", String(best)],
  ];
  for (const [k, v] of rows) {
    txt(k, cx - 6, y, C.S6, { align: "right" });
    txt(v, cx + 6, y, C.W);
    y += 11;
  }
  if (sc >= best && sc > 0) waveTxt("NUOVO RECORD!", cx, y + 1, [C.F6, C.N4, C.T4, C.M5], 1, 1);
  y += 14;
  for (const m of missions) {
    txt(`${m.done ? "✓" : "•"} ${m.text}`, cx, y, m.done ? C.N4 : C.S6, { align: "center" });
    y += 10;
  }
  y += 5;
  if (overDelay <= 0 && Math.floor(clock * 2) % 2 === 0) txt(isTouch ? "TOCCA PER RIPARTIRE" : "SPAZIO PER RIPARTIRE", cx, y, C.W, { align: "center" });
  y += 11;
  if (!isTouch) txt("ESC: CAMBIA NOME", cx, y, C.S6, { align: "center" });
  y += 15;
  drawBoard(cx, y);
}

function drawBoard(cx: number, y: number) {
  txt("CLASSIFICA", cx, y, C.F6, { align: "center" });
  y += 12;
  if (lbState === "loading") return void txt("...", cx, y, C.S6, { align: "center" });
  if (lbState === "off" || !lb) return void txt("OFFLINE", cx, y, C.S6, { align: "center" });
  if (!lb.rows.length) return void txt("SEI IL PRIMO!", cx, y, C.N4, { align: "center" });
  const w = Math.min(VW - 40, 170);
  const row = (rank: number, who: string, p: number, me: boolean) => {
    const c = me ? C.N4 : C.G6;
    txt(`${rank}.`, cx - w / 2, y, c);
    let s = who;
    const room = w - 26 - textWidth(String(p)) - 6;
    while (s.length > 1 && textWidth(s) > room) s = s.slice(0, -1);
    txt(s === who ? s : s.slice(0, -1) + ".", cx - w / 2 + 26, y, c);
    txt(String(p), cx + w / 2, y, c, { align: "right" });
    y += 10;
  };
  for (const r of lb.rows) row(r.rank, r.me ? "TU" : displayName(r), r.score, !!r.me);
  if (lb.me?.rank && lb.me.rank > lb.rows.length) row(lb.me.rank, "TU", lb.me.score, true);
  txt(`${lb.total} GIOCATORI`, cx, y + 2, C.S6, { align: "center" });
}

function drawWorld() {
  drawBackdrop();
  drawRings(false);
  drawGems();
  drawPods();
  drawRocks();
  drawGates();
  drawPlayer();
  drawRings(true);
  drawProbes();
  drawFx();
  drawBeams();
}

function drawCover() {
  drawWorld();
  veil(1, 0, 0, VW, 70);
  drawLogo(VW / 2, 14, 4);
  txt("UN TOTEM, UN RAZZO, CINQUE TAPPE", VW / 2, 56, C.T5, { align: "center" });
  // il gatto in grande con la fiammata
  const bx = Math.round(VW * 0.42);
  const by = Math.round(VH * 0.6);
  g.save();
  g.translate(bx, by);
  g.scale(2.2, 2.2);
  flameAt(-11, 10, true);
  catAt(A.up, 0, 0);
  g.restore();
  for (let i = 0; i < 40; i++) {
    const t = hash(i * 3.1);
    g.fillStyle = pick(SPARK);
    g.fillRect(Math.round(bx - 36 - t * 30 + hash(i) * 12), Math.round(by + 40 + t * 50 + (hash(i * 7) - 0.5) * 20), 1, 1);
  }
}

function draw() {
  g.setTransform(R, 0, 0, R, 0, 0);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "low";
  g.save();
  if (shake > 0) {
    const m = Math.min(5, Math.ceil(shake * 12));
    g.translate(rint(-m, m), rint(-m, m));
  }
  if (COVER) drawCover();
  else drawWorld();
  g.restore();
  if (!COVER) {
    if (state === "title") drawTitle();
    else {
      drawHud();
      if (paused) {
        veil(3);
        waveTxt("PAUSA", VW / 2, VH / 2 - 16, [C.W], 2, 1);
        txt(isTouch ? "TOCCA PER RIPRENDERE" : "P PER RIPRENDERE", VW / 2, VH / 2 + 8, C.S6, { align: "center" });
      }
      if (state === "over") drawOver();
    }
  }
  if (flash > 0) {
    g.fillStyle = checker(g, flashColor, flash > 0.12 ? 2 : 1);
    g.fillRect(0, 0, VW, VH);
  }
}

// ---------- loop ----------
let last = performance.now();
let acc = 0;
const STEP = 1 / 120;
const perf = { upd: 0, draw: 0, max: 0 };
function frame(t: number) {
  acc += Math.min(0.1, (t - last) / 1000);
  last = t;
  const t0 = performance.now();
  while (acc >= STEP) {
    update(STEP);
    acc -= STEP;
  }
  const t1 = performance.now();
  draw();
  const t2 = performance.now();
  // tempi medi (ms) di logica e disegno, per __am.perf in locale
  perf.upd = perf.upd * 0.95 + (t1 - t0) * 0.05;
  perf.draw = perf.draw * 0.95 + (t2 - t1) * 0.05;
  perf.max = Math.max(perf.max * 0.995, t2 - t0);
  requestAnimationFrame(frame);
}

layout();
reset();
if (COVER) {
  // copertina: un po' di volo simulato, poi la scena si ferma su un bel momento
  autopilot = true;
  camX = 2 * ZONE_PX + 1800;
  dist = camX / 10;
  for (let i = 0; i < 60; i++) update(STEP);
  gems = [];
  gates = [];
  rocks = [];
  rings = [];
  pods = [];
  parts = [];
  for (let i = 0; i < 7; i++) gems.push({ x: camX + VW * 0.62 + i * 14, y: VH * 0.55 - i * 4, big: i === 3, taken: false, magnet: false });
  addGate(camX + VW * 0.86, VH * 0.42, 70, Math.PI / 2);
  rocks.push({ x: camX + VW * 0.15, y: VH * 0.36, vx: 0, vy: 0, r: 16, size: 2, rot: 1, vr: 0, dead: false, near: false, done: false });
  rings.push({ x: camX + VW * 0.72, y: VH * 0.78, state: "wait" });
  const loop = () => {
    clock += 1 / 60;
    draw();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
} else {
  showForm(true);
  requestAnimationFrame(frame);
}
if (location.hostname === "localhost")
  Object.assign(window, {
    __am: {
      die: () => die("zap"),
      go: (m: number) => {
        camX = m * 10;
        nextX = camX + VW + 40;
        nextRing = camX + VW * 1.5;
        gates = [];
        gems = [];
        rocks = [];
        rings = [];
        lastZone = zoneIdx(m);
      },
      pod: (k?: Power) => givePod(k),
      get perf() {
        return { ...perf, canvas: [canvas.width, canvas.height] };
      },
      god: (on = true) => (godMode = on),
      beam: () => (beamT = 0),
      probe: () => (probeT = 0),
      get o() {
        return { gates, rocks, probes, beams, rings, camX, px: P.x, py: P.y, vy: P.vy, top: bandTop(), bot: bandBot(), clock, arcOn };
      },
      get w() {
        return { gates: gates.length, rocks: rocks.length, probes: probes.length, beams: beams.length, camX, px: P.x, speed: speed * speedMul, CEIL, FLOOR, VW, VH, S, R };
      },
      get s() {
        return { state, dist, mult, score: score(), y: P.y, mount: P.mount, kill: lastKill, gems: gemsTotal, missions };
      },
    },
  });
