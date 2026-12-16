// Only announce a save after the database has committed it. A successful
// preview, including a frame from the worker, says nothing about storage.
export async function restoreWork() {
  try {
    const db = await new Promise((resolve, reject) => {
      const opening = indexedDB.open('riffglass-playground', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('work');
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = opening.onblocked = reject;
    });
    const work = await new Promise((resolve, reject) => {
      const all = db.transaction('work').objectStore('work');
      const [keys, values] = [all.getAllKeys(), all.getAll()];
      all.transaction.oncomplete = () => resolve(new Map(keys.result.map((key, at) => [key, values.result[at]])));
      all.transaction.onabort = reject;
    });
    return { db, work };
  } catch {
    // A failed read cannot be distinguished from a missing project. Keep
    // the editor usable without overwriting data in an unreadable store.
    return {};
  }
}

// Queue at most one set of changed files during a write. A slider drag
// keeps just the newest value, even with a slow disk. When replacing a
// shared project, clear and put every entry in the same transaction.
export function workSaver(db, status) {
  let writing = false, replace = false;
  const pending = new Map();

  function commit() {
    const changes = new Map(pending);
    const clear = replace;
    pending.clear();
    writing = true;
    replace = false;

    function failed() {
      writing = false;
      // Keep unsaved edits for the next change, without automatic retries.
      if (!replace) {
        replace = clear;
        for (const [key, value] of changes) if (!pending.has(key)) pending.set(key, value);
      }
      status('failed');
    }
    let transaction;
    try {
      transaction = db.transaction('work', 'readwrite');
      transaction.onabort = failed;
      transaction.oncomplete = () => {
        writing = false;
        // One multiline paste can fire several events with identical
        // final text. Only discard duplicates of a successful write.
        if (!replace) for (const [key, value] of pending) {
          const previous = changes.get(key);
          if (changes.has(key) && (value === previous ||
              (value?.text !== undefined && value.text === previous?.text))) pending.delete(key);
        }
        if (replace || pending.size) commit();
        else status('saved');
      };
      const work = transaction.objectStore('work');
      if (clear) work.clear();
      for (const [key, value] of changes) {
        if (value === undefined) work.delete(key);
        else work.put(value, key);
      }
    } catch {
      if (!transaction) return failed();
      // A synchronous cloning error can follow a successful clear request.
      transaction.abort();
    }
  }

  return (changes, clear = false) => {
    if (!db) return status('unavailable');
    if (clear) {
      pending.clear();
      replace = true;
    }
    // The editor mutates source file objects in place. Keep a snapshot
    // of each text, without copying large binary attachments.
    for (const [key, value] of changes) pending.set(key, value?.text === undefined ? value : { text: value.text });
    status('saving');
    if (!writing) commit();
  };
}
