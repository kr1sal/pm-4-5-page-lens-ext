const MAX_NOTE_LENGTH = 5000;
const MAX_HOSTNAME_LENGTH = 253;

let queue = Promise.resolve();

function serialize(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

function validHostname(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_HOSTNAME_LENGTH;
}

async function readNotes() {
  const { domainNotes = {} } = await chrome.storage.local.get({ domainNotes: {} });
  return domainNotes;
}

async function getDomainNote(hostname) {
  const notes = await readNotes();
  const entry = notes[hostname];
  return { ok: true, note: entry ? entry.text : '', updatedAt: entry ? entry.updatedAt : null };
}

function saveDomainNote(hostname, text) {
  return serialize(async () => {
    const notes = await readNotes();
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (trimmed === '') {
      const existed = hostname in notes;
      delete notes[hostname];
      await chrome.storage.local.set({ domainNotes: notes });
      return { ok: true, removed: existed };
    }
    if (text.length > MAX_NOTE_LENGTH) {
      return { ok: false, error: `Заметка длиннее ${MAX_NOTE_LENGTH} символов` };
    }
    const updatedAt = new Date().toISOString();
    notes[hostname] = { text, updatedAt };
    await chrome.storage.local.set({ domainNotes: notes });
    return { ok: true, removed: false, updatedAt };
  });
}

async function getAllNotes() {
  const notes = await readNotes();
  const list = Object.entries(notes)
    .map(([hostname, entry]) => ({ hostname, text: entry.text, updatedAt: entry.updatedAt }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return { ok: true, notes: list };
}

async function handle(message) {
  const payload = message.payload || {};
  switch (message.type) {
    case 'GET_DOMAIN_NOTE':
      if (!validHostname(payload.hostname)) return { ok: false, error: 'Некорректный hostname' };
      return getDomainNote(payload.hostname);
    case 'SAVE_DOMAIN_NOTE':
      if (!validHostname(payload.hostname)) return { ok: false, error: 'Некорректный hostname' };
      return saveDomainNote(payload.hostname, payload.text);
    case 'GET_ALL_NOTES':
      return getAllNotes();
    default:
      return null;
  }
}

const HANDLED_TYPES = ['GET_DOMAIN_NOTE', 'SAVE_DOMAIN_NOTE', 'GET_ALL_NOTES'];

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !HANDLED_TYPES.includes(message.type)) return false;
  handle(message)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
  return true;
});
