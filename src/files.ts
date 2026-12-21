// Text and code files attached to a message. Unlike images, they are sent as text, so every model can use them.
export type AttachedFile = { id: string; name: string; content: string };

/** File extensions that are read as plain text. Lowercase, with the dot. */
export const TEXT_FILE_EXTENSIONS = [
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.tsv',
  '.xml',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.env',
  '.log',
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.mjs',
  '.cjs',
  '.py',
  '.rb',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cs',
  '.php',
  '.sh',
  '.bash',
  '.ps1',
  '.sql',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.svg',
];

/** For `<input type="file" accept="…">`: the extensions above, as a comma-separated list. */
export const TEXT_FILE_ACCEPT = TEXT_FILE_EXTENSIONS.join(',');

/** Files bigger than this are refused, so a huge log can't fill the chat or the browser's storage. */
export const MAX_TEXT_FILE_BYTES = 200 * 1024;

const hasTextExtension = (name: string) => {
  const lower = name.toLowerCase();
  return TEXT_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext));
};

/** True if the file looks like plain text or code, by its type or its name. */
export function isTextFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  if (type.startsWith('text/')) return true;
  if (type === 'application/json' || type === 'application/xml') return true;
  return hasTextExtension(file.name);
}

/**
 * Reads a text or code file for attaching to a message.
 * Throws an Error with a plain-English message if it is too large or doesn't look like text.
 */
export async function readTextFile(file: File): Promise<AttachedFile> {
  if (file.size > MAX_TEXT_FILE_BYTES) {
    throw new Error(`"${file.name}" is too large (max 200 KB).`);
  }
  const content = await file.text();
  // A NUL byte is a reliable sign of a binary file (an image, an archive, a compiled program).
  if (content.includes('\0')) {
    throw new Error(`"${file.name}" doesn't look like a text file.`);
  }
  return { id: crypto.randomUUID(), name: file.name, content };
}
