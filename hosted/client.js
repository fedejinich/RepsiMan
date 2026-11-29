'use strict';

const byId = id => document.getElementById(id);
const screen = byId('screen');
const paint = screen.getContext('2d', { alpha: false });
const nickname = byId('nickname');
const buttons = [...document.querySelectorAll('[data-key]')];
const allowed = new Set(buttons.map(button => button.dataset.key));
const held = new Map();
let session = null;
let boardRequest = 0;

function formatTicks(ticks) {
  // Match the game's NTSC clock: 60000/1001 frames per second.
  const ms = Math.round(ticks * 1001 / 60);
  return `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

async function refreshBoard() {
  const request = ++boardRequest;
  try {
    const response = await fetch('/api/hosted/board', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    const { entries, acceptingRuns } = await response.json();
    if (request !== boardRequest) return;
    const rows = entries.map(({ name, ticks }) => {
      const row = document.createElement('li');
      const label = document.createElement('span');
      const time = document.createElement('time');
      label.textContent = name;
      time.textContent = formatTicks(ticks);
      row.append(label, time);
      return row;
    });
    byId('scores').replaceChildren(...rows);
    byId('board-note').textContent = acceptingRuns ? (rows.length ? '' : 'Todavía no hay tiempos. ¡Marcá el primero!') : 'Por ahora las partidas son de práctica. No se anotan tiempos.';
  } catch {
    if (request === boardRequest) byId('board-note').textContent = 'No se pudo actualizar la tabla de amigos.';
  }
}

function syncKeys() {
  const keys = [...new Set(held.values())].sort();
  for (const button of buttons) button.classList.toggle('pressed', keys.includes(button.dataset.key));
  if (session?.ready && session.socket.readyState === WebSocket.OPEN) {
    const packet = JSON.stringify({ keys });
    if (packet !== session.lastKeys) session.socket.send(packet);
    session.lastKeys = packet;
  }
}

function resetKeys() {
  held.clear();
  syncKeys();
}

window.addEventListener('keydown', event => {
  if (!session?.ready || !allowed.has(event.code) || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.closest?.('button') && event.code === 'Enter') return;
  event.preventDefault();
  if (!event.repeat) {
    held.set(event.code, event.code);
    syncKeys();
  }
});
window.addEventListener('keyup', event => { if (held.delete(event.code)) syncKeys(); });
for (const button of buttons) {
  button.addEventListener('pointerdown', event => {
    if (!session?.ready || event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    held.set(event.pointerId, button.dataset.key);
    syncKeys();
  });
  button.addEventListener('lostpointercapture', event => { if (held.delete(event.pointerId)) syncKeys(); });
  button.addEventListener('click', event => {
    if (!session?.ready || event.detail !== 0) return;
    held.set('activation', button.dataset.key);
    syncKeys();
    const current = session;
    setTimeout(() => { if (session === current && held.delete('activation')) syncKeys(); }, 80);
  });
}
window.addEventListener('pointercancel', resetKeys);
window.addEventListener('blur', resetKeys);
document.addEventListener('visibilitychange', () => { if (document.hidden) resetKeys(); });

function unlockAudio() {
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    const audio = new Audio();
    audio.resume().catch(() => {});
    const silence = audio.createBufferSource();
    silence.buffer = audio.createBuffer(1, 1, audio.sampleRate);
    silence.connect(audio.destination);
    silence.start();
    return audio;
  } catch { return null; }
}

function playAudio(current, packet) {
  const audio = current.audio;
  if (!audio || audio.state !== 'running' || document.hidden || packet.byteLength < 7) return;
  const rate = packet.getUint32(1, true);
  const count = (packet.byteLength - 5) / 2;
  if (!Number.isInteger(count) || count > 2048 || rate < 8000 || rate > 96000) return;
  if (current.audioEnd > audio.currentTime + 0.12) return;
  const buffer = audio.createBuffer(1, count, rate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < count; i++) samples[i] = packet.getInt16(5 + i * 2, true) / 32768;
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  const start = Math.max(audio.currentTime + 0.005, current.audioEnd);
  source.start(start);
  current.audioEnd = start + buffer.duration;
}

async function decodeJpeg(bytes) {
  const blob = new Blob([bytes], { type: 'image/jpeg' });
  if (window.createImageBitmap) return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
    return image;
  } finally { URL.revokeObjectURL(url); }
}

async function showFrame(current, bytes) {
  current.latest = bytes;
  if (current.decoding) return;
  current.decoding = true;
  while (session === current && current.latest) {
    const next = current.latest;
    current.latest = null;
    try {
      const image = await decodeJpeg(next);
      if (session === current && !document.hidden) paint.drawImage(image, 0, 0, screen.width, screen.height);
      image.close?.();
    } catch { /* A damaged frame does not end the stream. */ }
  }
  current.decoding = false;
}

function finish(message) {
  if (!session) return;
  resetKeys();
  const current = session;
  session = null;
  current.socket.close();
  current.audio?.close().catch(() => {});
  byId('notice').textContent = message;
  byId('game').hidden = true;
  byId('lobby').hidden = false;
  nickname.focus({ preventScroll: true });
}

function onMessage(current, data) {
  if (data instanceof ArrayBuffer) {
    if (!data.byteLength || document.hidden) return;
    const packet = new DataView(data);
    if (packet.getUint8(0) === 1) showFrame(current, new Uint8Array(data, 1));
    if (packet.getUint8(0) === 2) playAudio(current, packet);
    return;
  }
  const info = JSON.parse(data);
  switch (info.type) {
    case 'status': byId('notice').textContent = info.message; break;
    case 'error': finish(info.message); break;
    case 'ready':
      current.ready = true;
      byId('notice').textContent = '';
      byId('hint').textContent = 'En la portada, apretá Enter. En el menú, elegí con S.';
      break;
    case 'state':
      byId('hint').textContent = info.active ? `Nivel ${info.level}` : info.title ? 'Portada: apretá Enter.' : info.menu ? 'Menú: elegí con las flechas y confirmá con S.' : 'Preparando el recorrido…';
      byId('clock').textContent = info.active ? formatTicks(info.ticks) : '';
      break;
    case 'result':
      current.result = info.message;
      byId('notice').textContent = info.message;
      refreshBoard();
      break;
  }
}

nickname.addEventListener('input', () => nickname.setCustomValidity(''));
byId('entry').addEventListener('submit', event => {
  event.preventDefault();
  if (session) return;
  const name = nickname.value.trim();
  if (!name) {
    nickname.setCustomValidity('Escribí un apodo para jugar.');
    nickname.reportValidity();
    return;
  }
  const url = new URL('/api/hosted/play', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url.href);
  socket.binaryType = 'arraybuffer';
  const current = session = { socket, audio: unlockAudio(), audioEnd: 0, ready: false };
  byId('lobby').hidden = true;
  byId('game').hidden = false;
  byId('notice').textContent = 'Conectando con el arcade…';
  byId('hint').textContent = 'Preparando la partida…';
  byId('clock').textContent = '';
  paint.clearRect(0, 0, screen.width, screen.height);
  screen.focus();
  socket.onopen = () => { if (session === current) socket.send(JSON.stringify({ nickname: name })); };
  socket.onmessage = event => { if (session === current) onMessage(current, event.data); };
  socket.onclose = () => { if (session === current) finish(current.result || 'Se cerró la conexión. Podés volver a jugar.'); };
  socket.onerror = () => { if (session === current) finish('No pudimos conectar con el arcade. Volvé a intentarlo.'); };
});
byId('end').addEventListener('click', () => finish('Terminaste la sesión.'));
window.addEventListener('pagehide', () => finish('Terminaste la sesión.'));
refreshBoard();
