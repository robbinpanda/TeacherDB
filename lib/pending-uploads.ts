export type PendingUpload = {
  id: string; file: File; fileName: string; profileId?: string;
  metadata: { subject: string; grade: string; sourceYear: string; sourceExamType: string; sourceRegion: string; sourceTextbook: string; sourceSchool: string };
};

async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("jianti-pending-uploads", 1);
    let abandoned = false;
    function unavailable() {
      abandoned = true;
      clearTimeout(timeout);
      reject(new Error("无法访问浏览器的导入缓存"));
    }
    const timeout = setTimeout(unavailable, 5000);
    request.onupgradeneeded = () => request.result.createObjectStore("files", { keyPath: "id" });
    request.onblocked = request.onerror = unavailable;
    request.onsuccess = () => {
      clearTimeout(timeout);
      if (abandoned) request.result.close();
      else resolve(request.result);
    };
  });
}

type StoredUpload = Omit<PendingUpload, "file"> & { file: File | ArrayBuffer; mimeType?: string };

function writeBatch(db: IDBDatabase, files: StoredUpload[]) {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("files", "readwrite");
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("浏览器保存任务失败"));
    try {
      const store = transaction.objectStore("files");
      for (const file of files) store.put(file);
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

export async function persistPendingUploads(files: PendingUpload[]) {
  const db = await database();
  try {
    try {
      await writeBatch(db, files);
    } catch (error) {
      // Some WebKit storage modes reject File/Blob but accept ArrayBuffer.
      // Bound this extra in-memory copy to one maximum-sized paper per batch.
      if ((error instanceof DOMException && error.name === "QuotaExceededError")
        || files.reduce((sum, item) => sum + item.file.size, 0) > 100 * 1024 * 1024) throw error;
      const encoded: StoredUpload[] = [];
      for (const item of files) encoded.push({ ...item, mimeType: item.file.type, file: await item.file.arrayBuffer() });
      await writeBatch(db, encoded);
    }
  } finally { db.close(); }
}

export async function readPendingUploads(): Promise<PendingUpload[]> {
  const db = await database();
  try {
    const rows = await new Promise<StoredUpload[]>((resolve, reject) => {
      const request = db.transaction("files").objectStore("files").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return rows.map(({ file, mimeType, ...item }) => ({
      ...item, file: file instanceof ArrayBuffer ? new File([file], item.fileName, { type: mimeType }) : file,
    }));
  } finally { db.close(); }
}

export async function removePendingUpload(id: string) {
  const db = await database();
  try {
    await new Promise<void>((resolve,reject) => {
      const transaction = db.transaction("files", "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore("files").delete(id);
    });
  } finally { db.close(); }
}
