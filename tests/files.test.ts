import { describe, expect, it } from 'vitest';
import {
  isTextFile,
  MAX_TEXT_FILE_BYTES,
  readTextFile,
  TEXT_FILE_ACCEPT,
  TEXT_FILE_EXTENSIONS,
} from '../src/files';

const file = (name: string, content: BlobPart, type = '') => new File([content], name, { type });

describe('isTextFile', () => {
  it('accepts text and code by MIME type or by file extension', () => {
    expect(isTextFile(file('notes', 'hi', 'text/plain'))).toBe(true);
    expect(isTextFile(file('data', '{}', 'application/json'))).toBe(true);
    expect(isTextFile(file('style', '<svg/>', 'application/xml'))).toBe(true);
    expect(isTextFile(file('README.md', '# hi'))).toBe(true);
    expect(isTextFile(file('app.TS', 'const x = 1;'))).toBe(true);
    expect(isTextFile(file('main.py', 'print(1)'))).toBe(true);
  });

  it('rejects images and other binary files', () => {
    expect(isTextFile(file('photo.png', 'x', 'image/png'))).toBe(false);
    expect(isTextFile(file('archive.zip', 'x', 'application/zip'))).toBe(false);
    expect(isTextFile(file('program.exe', 'x', 'application/octet-stream'))).toBe(false);
  });

  it('lists extensions for the file picker', () => {
    expect(TEXT_FILE_EXTENSIONS).toContain('.txt');
    expect(TEXT_FILE_EXTENSIONS).toContain('.ts');
    expect(TEXT_FILE_ACCEPT).toContain('.txt');
    expect(TEXT_FILE_ACCEPT).toContain('.ts');
  });
});

describe('readTextFile', () => {
  it('reads a text or code file with its name and content', async () => {
    const attached = await readTextFile(file('notes.txt', 'hello world', 'text/plain'));
    expect(attached.name).toBe('notes.txt');
    expect(attached.content).toBe('hello world');
    expect(attached.id).toBeTruthy();
  });

  it('refuses files over 200 KB', async () => {
    const big = file('big.txt', 'x'.repeat(MAX_TEXT_FILE_BYTES + 1), 'text/plain');
    await expect(readTextFile(big)).rejects.toThrow(/too large/i);
  });

  it('refuses binary content even if the name looks like text', async () => {
    await expect(readTextFile(file('fake.txt', 'abc\0def'))).rejects.toThrow(/doesn't look like a text file/i);
  });
});
