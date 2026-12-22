// The systems this browser built, by checksum: an update from one of them sends only what changed, with the same
// switches. Kept in IndexedDB; without it everything still works, with the whole system sent.
import { systemOf, sectorSum } from './patch.js';

const KEEP = 12;

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('uv5r-builds', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('systems', { keyPath: 'sum' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const done = q => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });

export async function remember(image, switches, sha) {
  try {
    const sys = systemOf(image);
    if (!sys) return;
    const db = await open(), all = await done(db.transaction('systems').objectStore('systems').getAll());
    const st = db.transaction('systems', 'readwrite').objectStore('systems');
    all.sort((a, b) => b.at - a.at).slice(KEEP - 1).forEach(x => st.delete(x.sum));
    await done(st.put({ sum: sectorSum(sys), sys, switches, sha, at: Date.now() }));
    db.close();
  } catch { /* private window or no room */ }
}

export async function recall(sum) {
  try {
    const db = await open(), r = await done(db.transaction('systems').objectStore('systems').get(sum));
    db.close();
    return r || null;
  } catch { return null; }
}
