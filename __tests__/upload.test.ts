import * as FileSystem from 'expo-file-system/legacy';
import { findLocalFile } from '../lib/upload';

const APP = 'file:///var/mobile/Containers/Data/Application';
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///var/mobile/Containers/Data/Application/NEW/Documents/',
  cacheDirectory: 'file:///var/mobile/Containers/Data/Application/NEW/Library/Caches/',
  getInfoAsync: jest.fn(),
}));
const info = FileSystem.getInfoAsync as jest.Mock;
const onDisk = (...files: string[]) => info.mockImplementation(async (u: string) => ({ exists: files.includes(u) }));

test('a file that is where it was is found', async () => {
  onDisk(`${APP}/NEW/Library/Caches/a.jpg`);
  expect(await findLocalFile(`${APP}/NEW/Library/Caches/a.jpg`)).toBe(`${APP}/NEW/Library/Caches/a.jpg`);
});

test('a file is found after an iPhone update moved the folder', async () => {
  onDisk(`${APP}/NEW/Library/Caches/ImagePicker/a.jpg`);
  expect(await findLocalFile(`${APP}/OLD/Library/Caches/ImagePicker/a.jpg`))
    .toBe(`${APP}/NEW/Library/Caches/ImagePicker/a.jpg`);
});

test('a deleted file is reported gone, a passing error is not', async () => {
  onDisk();
  expect(await findLocalFile(`${APP}/OLD/Documents/a.jpg`)).toBeNull();
  info.mockRejectedValue(new Error('busy'));
  expect(await findLocalFile('file:///a.jpg')).toBe('file:///a.jpg');
});
