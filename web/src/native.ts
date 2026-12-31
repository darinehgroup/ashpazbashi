// What is different in the app on the phone from the same pages in a browser.
import { Capacitor } from '@capacitor/core';

export const isApp = Capacitor.isNativePlatform();
export const VERSION: string = import.meta.env.VITE_APP_VERSION;
