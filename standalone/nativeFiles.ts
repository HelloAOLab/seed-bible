import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import type { NativeFiles } from "../packages/seed-bible/seed-bible/app/nativeFiles";

/** Where saved files go inside the phone's Documents folder. */
const DOCUMENTS_FOLDER = "Seed Bible";
/** Where shared files wait, inside the app's cache, for other apps to read. */
const SHARED_FOLDER = "shared-files";
const SHARED_FILE_LIFETIME_MS = 24 * 60 * 60 * 1000;

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      // "data:image/png;base64,AAAA": Capacitor wants only the last part.
      resolve(String(reader.result).split(",")[1] ?? "");
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read the file."));
    reader.readAsDataURL(file);
  });
}

/** Clears out files shared long enough ago that nothing is reading them. */
async function deleteOldSharedFiles(): Promise<void> {
  try {
    const { files } = await Filesystem.readdir({
      directory: Directory.Cache,
      path: SHARED_FOLDER,
    });
    // Each folder is named after the time it was made.
    const old = files.filter(
      ({ name }) => Date.now() - Number(name) > SHARED_FILE_LIFETIME_MS
    );
    await Promise.all(
      old.map(({ name }) =>
        Filesystem.rmdir({
          directory: Directory.Cache,
          path: `${SHARED_FOLDER}/${name}`,
          recursive: true,
        })
      )
    );
  } catch {
    // Nothing has been shared yet. If it's anything else, the phone clears the
    // cache itself when it runs low on space.
  }
}

async function share(file: File): Promise<"shared" | "cancelled"> {
  await deleteOldSharedFiles();
  // The share sheet takes a file on disk rather than its contents. Each gets
  // its own folder, because the app it was shared to may still be reading an
  // earlier image of the same verse.
  const { uri } = await Filesystem.writeFile({
    directory: Directory.Cache,
    path: `${SHARED_FOLDER}/${Date.now()}/${file.name}`,
    data: await readAsBase64(file),
    recursive: true,
  });
  try {
    await Share.share({ files: [uri] });
    return "shared";
  } catch (error) {
    // The plugin reports closing the sheet as an error with this message.
    if (error instanceof Error && /cancell?ed/i.test(error.message)) {
      return "cancelled";
    }
    throw error;
  }
}

async function save(file: File): Promise<"saved" | "shared" | "cancelled"> {
  // iOS's share sheet has Save Image and Save to Files; Android's has neither.
  if (Capacitor.getPlatform() === "android") {
    const dot = file.name.lastIndexOf(".");
    // The time keeps a second image of a verse from replacing the first.
    const name = `${file.name.slice(0, dot)}-${Date.now()}${file.name.slice(dot)}`;
    try {
      await Filesystem.writeFile({
        directory: Directory.Documents,
        path: `${DOCUMENTS_FOLDER}/${name}`,
        data: await readAsBase64(file),
        recursive: true,
      });
      return "saved";
    } catch (error) {
      // Android 10 and older need a storage permission we don't ask for.
      console.warn("Could not save to Documents; sharing instead.", error);
    }
  }
  return share(file);
}

export const capacitorFiles: NativeFiles = { share, save };
