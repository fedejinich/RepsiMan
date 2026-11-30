const keys = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'KeyW',
  'KeyA',
  'KeyD',
  'Space',
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
]);
const unit = (n) => Number.isFinite(n) && n >= 0 && n <= 1;

export function inputMessage(msg) {
  if (msg?.type === 'reset') return { type: 'reset' };
  if (msg?.type === 'key' && keys.has(msg.code) && typeof msg.down === 'boolean')
    return { type: 'key', code: msg.code, down: msg.down };
  if (
    msg?.type === 'touch' &&
    Array.isArray(msg.points) &&
    msg.points.length <= 10 &&
    msg.points.every(
      (p) => p && Number.isInteger(p.id) && p.id >= 0 && p.id <= 31 && unit(p.x) && unit(p.y),
    ) &&
    new Set(msg.points.map((p) => p.id)).size === msg.points.length
  )
    return { type: 'touch', points: msg.points.map(({ id, x, y }) => ({ id, x, y })) };
  throw Error('Invalid control');
}

// Only the private TURN switch can be the peer. No data channels, DNS names or trickle ICE.
export function answerSdp(msg) {
  if (msg?.type !== 'answer' || typeof msg.sdp !== 'string' || msg.sdp.length > 32768)
    throw Error('Invalid answer');
  const lines = msg.sdp.split(/\r?\n/);
  const candidates = lines.filter((l) => l.startsWith('a=candidate:'));
  const media = lines.filter((l) => l.startsWith('m='));
  if (
    lines[0] !== 'v=0' ||
    media.length !== 2 ||
    !['audio', 'video'].every((type) => media.some((l) => l.startsWith(`m=${type} `))) ||
    !candidates.length ||
    candidates.some((l) => !/^a=candidate:\S+ [12] udp \d+ 192\.0\.2\.1 \d+ typ relay(?: |$)/i.test(l)) ||
    lines.some(
      (l) =>
        l.startsWith('a=remote-candidates:') ||
        l.startsWith('a=identity:') ||
        (l.startsWith('c=') && !/^c=IN IP4 (?:0\.0\.0\.0|192\.0\.2\.1)$/.test(l)),
    )
  )
    throw Error('Expected private relayed audio/video');
  return msg.sdp;
}
