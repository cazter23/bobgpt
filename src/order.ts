// The order the sidebar shows chats in, for Alt+Up and Alt+Down: pinned chats first, then each folder's chats
// (folders in their own order, leaving out the ones in a collapsed folder, which you can't see), then the chats
// that aren't in a folder.
import type { Chat, Folder } from './storage';

export function chatsInSidebarOrder(chats: Chat[], folders: Folder[]): Chat[] {
  const pinned = chats.filter((c) => c.pinned === true);
  const rest = chats.filter((c) => c.pinned !== true);
  const folderIds = new Set(folders.map((f) => f.id));
  const inFolders = folders.filter((f) => !f.collapsed).flatMap((f) => rest.filter((c) => c.folderId === f.id));
  const unfiled = rest.filter((c) => !c.folderId || !folderIds.has(c.folderId));
  return [...pinned, ...inFolders, ...unfiled];
}
