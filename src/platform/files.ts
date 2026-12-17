// Save and open files (docs/architecture.md section 10). The browser now:
// a download, and the browser's file picker. Under Tauri later only this
// file changes (desktop save and open dialogs); the callers stay the same.

/** Gives text to the player as a file download named name. */
export function downloadTextFile(name: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  // The download has started from the URL; let it go a little later.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A file the player picked: its name and its text. */
export interface OpenedFile {
  name: string;
  text: string;
}

/**
 * Lets the player pick one file (accept: file types, e.g. '.portsave,.json')
 * and reads it as text. Resolves null when the player cancels. Rejects with
 * a readable message when the file is empty, too large, or cannot be read.
 * In older browsers a cancel is not reported, so the promise may never
 * settle: callers must not lock anything while waiting for it.
 */
export function openTextFile(accept: string, maxBytes: number): Promise<OpenedFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    // Not added to the page: nothing is left behind if the browser never
    // tells that the picker was closed (older browsers send no 'cancel').
    input.addEventListener('cancel', () => resolve(null));
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      if (file.size === 0) {
        reject(new Error(`File "${file.name}" kosong.`));
        return;
      }
      if (file.size > maxBytes) {
        const mb = Math.round(maxBytes / 1e6);
        reject(new Error(`File "${file.name}" terlalu besar (lebih dari ${mb} MB).`));
        return;
      }
      file.text().then(
        (text) => resolve({ name: file.name, text }),
        () => reject(new Error(`File "${file.name}" tidak bisa dibaca.`)),
      );
    });
    input.click();
  });
}
