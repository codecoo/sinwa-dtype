// Media stays in the current Windows renderer profile instead of the JSON archive.
function openLibrary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sinwa-meeting-media', 3);
    let blocked = false;
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) request.result.createObjectStore('recordings');
      if (event.oldVersion < 2) request.result.createObjectStore('clips', {keyPath: 'id'});
      if (event.oldVersion < 3) {
        const drafts = request.result.createObjectStore('drafts', {keyPath: ['id', 'index']});
        drafts.createIndex('kind', 'kind');
      }
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Another Sinwa window is using an older media library.'));
    };
    request.onsuccess = () => {
      const library = request.result;
      library.onversionchange = () => library.close();
      if (blocked) library.close();
      else resolve(library);
    };
    request.onerror = () => reject(request.error);
  });
}

async function libraryTransaction(stores, mode, operation) {
  const library = await openLibrary();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = library.transaction(stores, mode);
      let request;
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
      try {
        request = operation(transaction);
      } catch (error) {
        reject(error);
        transaction.abort();
      }
    });
  } finally {
    library.close();
  }
}

export function localLibrary(storeName, mode, operation) {
  return libraryTransaction(storeName, mode, transaction => operation(transaction.objectStore(storeName)));
}

export function meetingMedia(mode, operation) {
  return localLibrary('recordings', mode, operation);
}

const draftStore = (mode, action) => localLibrary('drafts', mode, action);

export function meetingAudioName(name, type = '') {
  const format = type.split(';')[0].toLowerCase();
  const extension = format.endsWith('/mp4') ? 'm4a' : format.endsWith('/ogg') ? 'ogg' :
    format === 'audio/wav' || format === 'audio/wave' || format === 'audio/x-wav' ? 'wav' : 'webm';
  return name.replace(/\.(?:webm|mp4|m4a|ogg|wav)$/i, '') + '.' + extension;
}

export function draftRecording(id, type, name, notifyFailure) {
  let tail = Promise.resolve();
  let index = 0;
  let failed = false;
  const created = Date.now();
  return {
    add(blob, format = type) {
      const position = index++;
      tail = tail.then(async () => {
        if (failed) return;
        if (position === 0) {
          // The metadata and media share the same database transaction.
          await draftStore('readwrite', store => {
            const mimeType = blob.type || format;
            const filename = meetingAudioName(name, mimeType);
            store.put({id, index: -1, kind: 'recording', type: mimeType, name: filename, created});
            return store.put({id, index: 0, blob});
          });
        } else {
          await draftStore('readwrite', store => store.put({id, index: position, blob}));
        }
      }).catch(() => {
        failed = true;
        notifyFailure();
      });
    },
    finish(discard) {
      return discard ? tail.then(() => removeDraft(id)) : tail;
    },
  };
}

export function listDrafts() {
  return draftStore('readonly', store => store.index('kind').getAll('recording'));
}

function draftRange(id) {
  return IDBKeyRange.bound([id, -1], [id, Number.MAX_SAFE_INTEGER]);
}

export async function restoreDraft(id) {
  const [info, ...chunks] = await draftStore('readonly', store => store.getAll(draftRange(id)));
  if (!info || !chunks.length) throw new Error("No audio was recovered from this draft.");
  return new File(chunks.map(chunk => chunk.blob), info.name, {type: info.type});
}

export function removeDraft(id) {
  return draftStore('readwrite', store => store.delete(draftRange(id)));
}

export function replaceDraftAudio(id, file, created) {
  return draftStore('readwrite', store => {
    store.delete(draftRange(id));
    store.put({id, index: -1, kind: 'recording', name: file.name, type: file.type, created});
    return store.put({id, index: 0, blob: file});
  });
}

export function removeMeetingMedia(meetingId, draftId) {
  if (!draftId) return meetingMedia('readwrite', store => store.delete(meetingId));
  return libraryTransaction(['recordings', 'drafts'], 'readwrite', transaction => {
    transaction.objectStore('recordings').delete(meetingId);
    return transaction.objectStore('drafts').delete(draftRange(draftId));
  });
}
