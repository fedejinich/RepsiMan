const game = document.querySelector('#game');
const panel = document.querySelector('#panel');
const status = document.querySelector('#status');
const retry = document.querySelector('#retry');
const sound = document.querySelector('#sound');
const directions = document.querySelector('#directions');
const action = document.querySelector('#action');
const modes = new Map([
  ['start', ['Iniciar', 'Enter']],
  ['skip', ['Saltar intro', 'Escape']],
  ['menu', ['Elegir', 'Enter']],
  ['race', ['Saltar', 'Space']],
  ['result', ['Reintentar', 'Enter']],
]);

function cleanAddress() {
  history.replaceState(null, '', '/');
}

const codes = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'KeyA',
  'KeyD',
  'KeyW',
  'Space',
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
]);

function bindControls(send, signal, enableSound) {
  const held = new Map();
  const pointers = new Map();
  const buttons = [...directions.querySelectorAll('button'), action];
  const options = { signal };
  function press(owner, code) {
    if (held.has(owner)) return;
    if (![...held.values()].includes(code)) send({ type: 'key', code, down: true });
    held.set(owner, code);
    for (const button of buttons) if (button.dataset.code === code) button.toggleAttribute('data-held', true);
    enableSound();
  }
  function release(owner) {
    const code = held.get(owner);
    if (!held.delete(owner) || [...held.values()].includes(code)) return;
    send({ type: 'key', code, down: false });
    for (const button of buttons) if (button.dataset.code === code) button.removeAttribute('data-held');
  }
  function reset() {
    if (held.size || pointers.size) send({ type: 'reset' });
    held.clear();
    pointers.clear();
    for (const button of buttons) button.removeAttribute('data-held');
  }
  signal.addEventListener('abort', reset, { once: true });
  window.addEventListener('blur', reset, options);
  matchMedia('(orientation: portrait)').addEventListener('change', reset, options);
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) reset();
    },
    options,
  );
  for (const type of ['keydown', 'keyup']) {
    window.addEventListener(
      type,
      (event) => {
        if (!codes.has(event.code)) return;
        const down = type === 'keydown';
        if (
          down &&
          (event.target instanceof HTMLButtonElement ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            (event.shiftKey && event.code === 'Tab'))
        )
          return;
        if (!down && !held.has(event.code)) return;
        event.preventDefault();
        if (!down) release(event.code);
        else if (!event.repeat) press(event.code, event.code);
      },
      options,
    );
  }
  for (const button of buttons) {
    button.addEventListener(
      'pointerdown',
      (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        press(event.pointerId, button.dataset.code);
      },
      options,
    );
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
      button.addEventListener(type, (event) => release(event.pointerId), options);
    button.addEventListener('contextmenu', (event) => event.preventDefault(), options);
    button.addEventListener(
      'click',
      (event) => {
        if (event.detail !== 0) return;
        press('activation', button.dataset.code);
        release('activation');
      },
      options,
    );
  }
  function snapshot() {
    send({ type: 'touch', points: [...pointers.values()] });
  }
  game.addEventListener(
    'pointerdown',
    (event) => {
      if (
        event.button !== 0 ||
        pointers.has(event.pointerId) ||
        pointers.size >= 10 ||
        !game.videoWidth ||
        !game.videoHeight
      )
        return;
      const box = game.getBoundingClientRect();
      const scale = Math.min(box.width / game.videoWidth, box.height / game.videoHeight);
      if (!scale) return;
      const width = scale * game.videoWidth;
      const height = scale * game.videoHeight;
      const x = (event.clientX - box.left - (box.width - width) / 2) / width;
      const y = (event.clientY - box.top - (box.height - height) / 2) / height;
      if (x < 0 || y < 0 || x > 1 || y > 1) return;
      event.preventDefault();
      enableSound();
      game.focus({ preventScroll: true });
      game.setPointerCapture(event.pointerId);
      const used = new Set([...pointers.values()].map((point) => point.id));
      let id = 0;
      while (used.has(id)) id++;
      pointers.set(event.pointerId, { id, x, y });
      snapshot();
    },
    options,
  );
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    game.addEventListener(
      type,
      (event) => {
        if (pointers.delete(event.pointerId)) snapshot();
      },
      options,
    );
  }
  game.addEventListener('contextmenu', (event) => event.preventDefault(), options);
  return reset;
}

function connect() {
  panel.hidden = false;
  retry.hidden = true;
  sound.hidden = true;
  status.textContent = 'Buscando tu partida…';
  if (!window.RTCPeerConnection) {
    status.textContent = 'Abrí la sala en un navegador compatible con WebRTC.';
    return;
  }
  const session = new AbortController();
  const { signal } = session;
  const endpoint = new URL('/seat', location.href);
  endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(endpoint);
  let pc, resetControls;
  let mode = 'start';
  let autoSound = true;
  function showControls() {
    const [label, code] = modes.get(mode);
    action.textContent = label;
    action.dataset.code = code;
    action.hidden = false;
    directions.hidden = mode !== 'race' && mode !== 'menu';
  }
  const deadline = setTimeout(() => end('La partida no respondió a tiempo.'), 60000);
  function end(message) {
    if (signal.aborted) return;
    session.abort();
    clearTimeout(deadline);
    ws.close();
    pc?.close();
    game.srcObject = null;
    game.muted = true;
    panel.hidden = false;
    retry.hidden = false;
    directions.hidden = action.hidden = sound.hidden = true;
    status.textContent = message;
  }
  function send(message) {
    if (ws.readyState !== WebSocket.OPEN || signal.aborted) return;
    if (ws.bufferedAmount > 32768) {
      end('Se interrumpió la conexión.');
      return;
    }
    ws.send(JSON.stringify(message));
  }
  ws.addEventListener('close', () => end('La sala se desconectó.'), { signal });
  ws.addEventListener('error', () => end('No se pudo conectar con la sala.'), { signal });
  window.addEventListener('pagehide', () => end('Saliste de la partida.'), { signal });
  game.addEventListener(
    'playing',
    () => {
      clearTimeout(deadline);
      panel.hidden = true;
      showControls();
      updateSound();
      if (matchMedia('(pointer: fine)').matches) game.focus({ preventScroll: true });
      resetControls = bindControls(send, signal, () => {
        if (autoSound && game.muted) void enableSound();
      });
    },
    { signal, once: true },
  );
  function updateSound() {
    sound.hidden = false;
    sound.textContent = game.muted ? 'Sonido: no' : 'Sonido: sí';
    sound.setAttribute('aria-label', game.muted ? 'Activar sonido' : 'Silenciar');
    sound.setAttribute('aria-pressed', String(!game.muted));
  }
  async function enableSound() {
    game.muted = false;
    try {
      await game.play();
    } catch {
      game.muted = true;
    }
    if (!signal.aborted) updateSound();
  }
  sound.addEventListener(
    'click',
    () => {
      autoSound = game.muted;
      if (autoSound) void enableSound();
      else {
        game.muted = true;
        updateSound();
      }
      game.focus({ preventScroll: true });
    },
    { signal },
  );
  ws.addEventListener(
    'message',
    async (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'error') {
          const message = String(msg.message || 'La sala no está disponible.');
          end(
            /busy|occupied|ocupad/i.test(message)
              ? 'Hay alguien jugando. Volvé a intentar en un rato.'
              : message.slice(0, 240),
          );
          return;
        }
        if (msg.type === 'controls' && modes.has(msg.mode)) {
          mode = msg.mode;
          if (resetControls) {
            resetControls();
            showControls();
          }
          return;
        }
        if (msg.type !== 'offer' || pc) return;
        status.textContent = 'Conectando el video…';
        pc = new RTCPeerConnection({ iceServers: [msg.turn], iceTransportPolicy: 'relay' });
        const stream = new MediaStream();
        pc.addEventListener(
          'track',
          ({ track }) => {
            stream.addTrack(track);
            if (!game.srcObject) game.srcObject = stream;
          },
          { signal },
        );
        pc.addEventListener(
          'connectionstatechange',
          () => {
            if (['failed', 'closed', 'disconnected'].includes(pc.connectionState))
              end('Se perdió la conexión con la partida.');
          },
          { signal },
        );
        game.addEventListener(
          'loadedmetadata',
          async () => {
            try {
              await game.play();
            } catch {
              if (!signal.aborted) {
                status.textContent = 'Tocá para empezar a jugar.';
                sound.hidden = false;
              }
            }
          },
          { signal, once: true },
        );
        await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        const localAnswer = await pc.createAnswer();
        const opus = localAnswer.sdp.match(/^a=rtpmap:(\d+) opus\/48000\/2\r?$/im);
        if (opus)
          localAnswer.sdp = localAnswer.sdp.replace(
            new RegExp(`(a=fmtp:${opus[1]} [^\\r\\n]+)`),
            (line) => line.replace(/;stereo=\d/g, '') + ';stereo=1',
          );
        await pc.setLocalDescription(localAnswer);
        function answer() {
          if (pc.iceGatheringState !== 'complete') return;
          pc.removeEventListener('icegatheringstatechange', answer);
          send({ type: 'answer', sdp: pc.localDescription.sdp });
        }
        pc.addEventListener('icegatheringstatechange', answer, { signal });
        answer();
      } catch {
        end('No se pudo iniciar la partida.');
      }
    },
    { signal },
  );
}

window.addEventListener('hashchange', cleanAddress);
retry.addEventListener('click', connect);
cleanAddress();
connect();
