/* A library file is named by its bytes: the first 16 bytes of their SHA-256 in hex, and its type
   (library.ts). An AVIF is decoded, so it's read only as the bytes its name says: other bytes there
   (a file changed on disk) are refused, and the pose falls back as an empty slot does, or the
   Maker doesn't open her. A PNG or WebP goes to an <img> by URL, which the exe serves. */
export async function addressed(read: (path: string) => Promise<Uint8Array>, path: string) {
  const bytes = await read(path), name = path.slice(path.lastIndexOf('/') + 1), ext = name.slice(name.lastIndexOf('.'));
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>), 0, 16);
  const is = [...d].map(x => x.toString(16).padStart(2, '0')).join('') + ext;
  if (is !== name) throw new Error(`${name} on disk isn't the bytes its name says: they're ${is}`);
  return bytes;
}
/* Is it on disk as its name says? False if it isn't, or can't be read. */
export const whole = (read: (path: string) => Promise<Uint8Array>, path: string) => addressed(read, path).then(() => true, () => false);
/* The files a library checks by their bytes, not just their size: the ones a page decodes. */
export const checked = (name: string) => name.endsWith('.avif');
