export function titleTheme(button: HTMLElement) {
  const track = document.createElement('audio');
  track.preload = 'none';
  track.volume = 0.52;
  button.after(track);
  const stop = () => {
    if (track.hasAttribute('src')) {
      track.pause();
      track.removeAttribute('src');
      track.load();
    }
    button.textContent = 'Escuchar tema';
    button.setAttribute('aria-pressed', 'false');
  };
  track.onended = stop;
  button.onclick = () => {
    if (track.hasAttribute('src')) {
      stop();
      return;
    }
    track.src = '/__private/title.wav';
    void track
      .play()
      .then(() => {
        if (track.paused) return;
        button.textContent = 'Detener tema';
        button.setAttribute('aria-pressed', 'true');
      })
      .catch(() => {
        if (!track.hasAttribute('src')) return;
        stop();
        button.textContent = 'Tema no disponible';
      });
  };
  return stop;
}
