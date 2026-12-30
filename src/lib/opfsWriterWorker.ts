/**
 * Dedicated Web Worker for streaming offline audio directly to OPFS via
 * `FileSystemFileHandle.createSyncAccessHandle()`.
 *
 * Safari / iOS WebKit does not expose `createWritable()` on the main thread, so
 * streaming through this worker avoids buffering multi-hour episodes in RAM.
 */

interface SyncAccessHandleLike {
  write: (buffer: ArrayBufferView | ArrayBuffer, options?: { at?: number }) => number;
  truncate: (newSize: number) => void;
  flush: () => void;
  close: () => void;
}

interface WorkerFileHandleLike extends FileSystemFileHandle {
  createSyncAccessHandle?: () => Promise<SyncAccessHandleLike>;
}

type IncomingMessage =
  | { type: 'open'; dirName: string; filename: string }
  | { type: 'write'; buffer: ArrayBuffer }
  | { type: 'close' }
  | { type: 'abort' };

type OutgoingMessage =
  | { type: 'opened' }
  | { type: 'unsupported' }
  | { type: 'written'; totalBytes: number }
  | { type: 'closed'; sizeBytes: number }
  | { type: 'aborted' }
  | { type: 'error'; message: string };

interface WorkerGlobalLike {
  postMessage: (message: OutgoingMessage) => void;
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<IncomingMessage>) => void
  ) => void;
}

const workerScope = globalThis as unknown as WorkerGlobalLike;

let activeDir: FileSystemDirectoryHandle | null = null;
let activeFilename = '';
let accessHandle: SyncAccessHandleLike | null = null;
let offset = 0;

function cleanupHandle(): void {
  if (accessHandle) {
    try {
      accessHandle.close();
    } catch {
      // ignore close errors
    }
    accessHandle = null;
  }
}

workerScope.addEventListener('message', (event: MessageEvent<IncomingMessage>) => {
  const msg = event.data;

  void (async () => {
    try {
      if (msg.type === 'open') {
        if (!navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
          workerScope.postMessage({ type: 'unsupported' });
          return;
        }
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle(msg.dirName, { create: true });
        const fileHandle = (await dir.getFileHandle(msg.filename, {
          create: true,
        })) as WorkerFileHandleLike;

        if (typeof fileHandle.createSyncAccessHandle !== 'function') {
          await dir.removeEntry(msg.filename).catch(() => {});
          workerScope.postMessage({ type: 'unsupported' });
          return;
        }

        const handle = await fileHandle.createSyncAccessHandle();
        handle.truncate(0);
        activeDir = dir;
        activeFilename = msg.filename;
        accessHandle = handle;
        offset = 0;
        workerScope.postMessage({ type: 'opened' });
        return;
      }

      if (msg.type === 'write') {
        if (!accessHandle) {
          workerScope.postMessage({ type: 'error', message: 'OPFS handle is not open.' });
          return;
        }
        const view = new Uint8Array(msg.buffer);
        const written = accessHandle.write(view, { at: offset });
        offset += written;
        workerScope.postMessage({ type: 'written', totalBytes: offset });
        return;
      }

      if (msg.type === 'close') {
        if (accessHandle) {
          accessHandle.flush();
          cleanupHandle();
        }
        workerScope.postMessage({ type: 'closed', sizeBytes: offset });
        activeDir = null;
        activeFilename = '';
        return;
      }

      if (msg.type === 'abort') {
        cleanupHandle();
        if (activeDir && activeFilename) {
          await activeDir.removeEntry(activeFilename).catch(() => {});
        }
        activeDir = null;
        activeFilename = '';
        offset = 0;
        workerScope.postMessage({ type: 'aborted' });
      }
    } catch (err) {
      cleanupHandle();
      if (activeDir && activeFilename) {
        await activeDir.removeEntry(activeFilename).catch(() => {});
      }
      activeDir = null;
      activeFilename = '';
      offset = 0;
      workerScope.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : 'OPFS worker write failed.',
      });
    }
  })();
});
