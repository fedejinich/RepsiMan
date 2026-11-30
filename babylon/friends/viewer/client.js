const game = document.querySelector('#game');
const panel = document.querySelector('#panel');
const status = document.querySelector('#status');
const retry = document.querySelector('#retry');
const sound = document.querySelector('#sound');
const invitation = document.querySelector('#invitation');
const linkField = document.querySelector('#original-link');
let token, disconnect;

const trimPadding = (text) => text.replace(/^[ \t\r\n\u00a0]+|[ \t\r\n\u00a0]+$/g, '');
function inviteToken(fragment) {
  if (!fragment.startsWith('#invite=') || fragment.length > 2048) return null;
  try {
    const value = trimPadding(decodeURIComponent(fragment.slice('#invite='.length)));
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function requestLink(message) {
  token = undefined;
  linkField.value = '';
  panel.hidden = false;
  retry.hidden = sound.hidden = true;
  status.textContent = message;
  invitation.hidden = false;
}

function useFragment(fragment) {
  const next = inviteToken(fragment);
  if (!next) {
    if (!disconnect)
      requestLink(fragment ? 'El enlace está incompleto o tiene caracteres de más.' : 'Falta la invitación.');
    return;
  }
  if (disconnect && next === token) return;
  disconnect?.('Cambiando de invitación…');
  token = next;
  connect();
}

function readAddress() {
  const fragment = location.hash;
  if (fragment) history.replaceState(null, '', location.pathname + location.search);
  useFragment(fragment);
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
  const keys = new Set();
  const pointers = new Map();
  const options = { signal };
  function reset() {
    keys.clear();
    pointers.clear();
    send({ type: 'reset' });
  }
  window.addEventListener('blur', reset, options);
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
        if (!down && !keys.has(event.code)) return;
        event.preventDefault();
        if (down && (event.repeat || keys.has(event.code))) return;
        if (down) {
          keys.add(event.code);
          enableSound();
        } else keys.delete(event.code);
        send({ type: 'key', code: event.code, down });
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
}

function connect() {
  panel.hidden = false;
  retry.hidden = true;
  sound.hidden = true;
  status.textContent = 'Buscando tu partida…';
  invitation.hidden = true;
  if (!window.RTCPeerConnection) {
    status.textContent = 'Abrí la invitación en un navegador compatible con WebRTC.';
    return;
  }
  const session = new AbortController();
  const { signal } = session;
  const endpoint = new URL('/seat', location.href);
  endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(endpoint);
  let pc;
  const deadline = setTimeout(() => end('La partida no respondió a tiempo.'), 60000);
  function end(message) {
    if (signal.aborted) return;
    session.abort();
    disconnect = undefined;
    clearTimeout(deadline);
    ws.close();
    pc?.close();
    game.srcObject = null;
    game.muted = true;
    panel.hidden = false;
    retry.hidden = false;
    sound.hidden = true;
    status.textContent = message;
  }
  disconnect = end;
  function send(message) {
    if (ws.readyState !== WebSocket.OPEN || signal.aborted) return;
    if (ws.bufferedAmount > 32768) {
      end('Se interrumpió la conexión.');
      return;
    }
    ws.send(JSON.stringify(message));
  }
  ws.addEventListener('open', () => send({ type: 'join', token }), { signal });
  ws.addEventListener('close', () => end('La sala se desconectó.'), { signal });
  ws.addEventListener('error', () => end('No se pudo conectar con la sala.'), { signal });
  window.addEventListener('pagehide', () => end('Saliste de la partida.'), { signal });
  game.addEventListener(
    'playing',
    () => {
      clearTimeout(deadline);
      panel.hidden = true;
      sound.hidden = !game.muted;
      game.focus({ preventScroll: true });
      bindControls(send, signal, enableSound);
    },
    { signal, once: true },
  );
  async function enableSound() {
    if (!game.muted) return;
    game.muted = false;
    try {
      await game.play();
      if (!signal.aborted) {
        sound.hidden = true;
        game.focus({ preventScroll: true });
      }
    } catch {
      if (!signal.aborted) {
        game.muted = true;
        sound.hidden = false;
      }
    }
  }
  sound.addEventListener('click', enableSound, { signal });
  ws.addEventListener(
    'message',
    async (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'error') {
          const message = String(msg.message || 'La sala no está disponible.');
          if (msg.code === 'invite-mismatch') {
            end(message);
            requestLink('La sala no reconoce esta invitación.');
            return;
          }
          end(
            /busy|occupied|ocupad/i.test(message)
              ? 'Hay alguien jugando. Volvé a intentar en un rato.'
              : message.slice(0, 240),
          );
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

invitation.addEventListener('submit', (event) => {
  event.preventDefault();
  const link = trimPadding(linkField.value);
  linkField.value = '';
  const prefix = location.origin + '/';
  if (!link.startsWith(prefix + '#invite=')) {
    requestLink('Necesitás el enlace de esta sala, incluido #invite=.');
    return;
  }
  useFragment(link.slice(prefix.length));
});
window.addEventListener('hashchange', readAddress);
retry.addEventListener('click', connect);
readAddress();
