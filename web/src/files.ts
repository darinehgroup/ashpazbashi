// Handing a file to the user: a download in a browser, the share sheet of the phone in the app.
import { isApp } from './native.ts';

export async function handOut(name: string, text: string): Promise<void> {
  if (isApp) return share(name, text);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers begin reading only after the click is over.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function share(name: string, text: string) {
  const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  try {
    await Share.share({ title: name, files: [uri] });
  } catch (error) {
    // Closing the sheet is an answer, not a failure.
    if (!/cancel/i.test(String((error as Error).message))) throw error;
  }
}
