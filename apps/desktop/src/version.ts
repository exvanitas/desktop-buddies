/* The app folder's version: the release's, from the root package.json, which tools/release/version.py
   checks against the tag. Vite writes the string itself into the built page, so the page says the
   version it was built as, whatever exe runs it. */
import { version } from '../../../package.json';

export const APP_VERSION: string = version;
