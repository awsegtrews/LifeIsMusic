// The user's own files. Swift scans the folders and reads the tags.
import { native } from './bridge.js';
import { emit } from './events.js';
import { ownFiles } from './tracks.js';
import { trackKey } from './util.js';

export const library = { tracks: [], folders: [] };

export async function loadLibrary() {
  const { folders, tracks } = JSON.parse(await native('library'));
  library.folders = folders;
  library.tracks = tracks.map(({ id, title, artist, album, length, format }) => ({
    id, title, artist, album, length, format, source: 'file',
  }));
  ownFiles.clear();
  for (const track of library.tracks) ownFiles.set(trackKey(track), track);
  emit('library');
}
