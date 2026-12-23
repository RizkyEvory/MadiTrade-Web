let audioCtx = null;
let wakeLock = null;
let originalTitle = document.title;
let unreadCount = 0;

export function notificationSupport() {
  const hasAPI = typeof Notification !== 'undefined';
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  return {
    supported: hasAPI,
    permission: hasAPI ? Notification.permission : 'unsupported',
    iosNeedsPwa: isIOS && !standalone && !hasAPI,
    wakeLockSupported: 'wakeLock' in navigator,
  };
}

export async function requestNotificationPermission() {
  const sup = notificationSupport();
  if (!sup.supported) return { ok: false, reason: sup.iosNeedsPwa ? 'iOS Safari memerlukan PWA terpasang untuk Notification API.' : 'Browser tidak mendukung Notification API.' };
  try {
    const res = await Notification.requestPermission();
    return { ok: res === 'granted', permission: res };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

export function playChime(kind = 'signal') {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    const now = audioCtx.currentTime;
    if (kind === 'alert') {
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.setValueAtTime(880, now + 0.11);
    } else {
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.09);
      osc.frequency.setValueAtTime(783.99, now + 0.18);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.35);
  } catch {
    // Abaikan jika browser memblokir autoplay audio
  }
}

export function notifyUser({ title, body, sound = true, browser = true, kind = 'signal' }) {
  if (sound) playChime(kind);
  unreadCount++;
  document.title = `(${unreadCount}) ${originalTitle}`;
  if (browser && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, {
        body,
        icon: './assets/icon-192.png',
        tag: 'maditrade-' + kind,
      });
    } catch {
      // Fall back gracefully
    }
  }
}

export function clearTitleBadge() {
  unreadCount = 0;
  document.title = originalTitle;
}

export async function toggleWakeLock(enable) {
  if (!('wakeLock' in navigator)) return { ok: false, reason: 'Wake Lock API tidak tersedia di browser ini.' };
  try {
    if (enable) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
      return { ok: true, active: true };
    } else {
      if (wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
      return { ok: true, active: false };
    }
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

window.addEventListener('focus', () => clearTitleBadge());
