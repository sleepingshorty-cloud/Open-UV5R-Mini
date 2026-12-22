// The pages as an app on the phone: the offline worker, and the offer to install it.
const $ = id => document.getElementById(id);
const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };

export const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const asApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const phone = matchMedia('(pointer: coarse) and (max-width: 60rem)').matches;

if ('serviceWorker' in navigator && window.isSecureContext)
  navigator.serviceWorker.register('sw.js').catch(() => { /* the page works without it */ });

const apply = () => document.documentElement.classList.toggle('as-app', asApp());
apply();
matchMedia('(display-mode: standalone)').addEventListener?.('change', apply);

let ask = null;
function offer() {
  const box = $('install');
  if (!box) return;
  box.hidden = asApp() || !!get('install-no') || !(ask || (ios && phone));
  $('i-text').textContent = ask ? 'Install: full screen, remote control first, works offline.'
    : 'Tap Share, then “Add to Home Screen”. Safari cannot reach the radio over Bluetooth.';
  $('i-yes').hidden = !ask;
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; offer(); });
window.addEventListener('appinstalled', () => { ask = null; offer(); });
$('i-yes')?.addEventListener('click', async () => {
  const a = ask;
  ask = null;
  await a?.prompt();
  offer();
});
$('i-no')?.addEventListener('click', () => { set('install-no', '1'); offer(); });
offer();
