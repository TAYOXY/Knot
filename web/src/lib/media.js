import { useEffect, useState } from 'react';
import { getToken } from './api';
import { decryptBytes } from './crypto';

/*
 * Attachments arrive as ciphertext. These helpers fetch the opaque bytes,
 * decrypt them in the browser, and expose a short-lived object URL.
 */

export async function fetchDecryptedBlob(fileId, roomKey, mime) {
  const token = getToken();
  const res = await fetch(`/api/files/${fileId}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error('Attachment could not be loaded');
  const encrypted = new Uint8Array(await res.arrayBuffer());
  const bytes = await decryptBytes(roomKey, encrypted);
  return new Blob([bytes], { type: mime || 'application/octet-stream' });
}

export async function downloadDecrypted(file, roomKey) {
  const blob = await fetchDecryptedBlob(file.id, roomKey, file.mime);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name || 'attachment';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Decrypt an attachment to a blob URL, revoking it on unmount. */
export function useDecryptedUrl(file, roomKey) {
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!file?.id || !roomKey) return undefined;
    let alive = true;
    let created = null;
    setUrl(null);
    setError(null);

    fetchDecryptedBlob(file.id, roomKey, file.mime)
      .then((blob) => {
        if (!alive) return;
        created = URL.createObjectURL(blob);
        setUrl(created);
      })
      .catch(() => {
        if (alive) setError('Could not open attachment');
      });

    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [file?.id, file?.mime, roomKey]);

  return { url, error };
}
