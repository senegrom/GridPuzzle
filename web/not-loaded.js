// What the app says when a part of it has not come, or cannot run here: one short
// line of its own that ends with what to do, also for the live camera, and a
// second line (`detail`) for the editor. The browser's own words follow there in
// brackets, for whoever helps, without the addresses.
const notLoaded = (message, detail, raw) => Object.assign(Error(message), { notLoaded: true,
  detail: [detail, raw && `(${String(raw).replace(/https?:\/\/[^\s'"]*\//g, "")})`].filter(Boolean).join(" ") });

// Reading and solving are WebAssembly programs, and Lockdown Mode switches
// WebAssembly off. Asked before anybody is told to go online.
export const noWebAssembly = () => typeof WebAssembly !== "undefined" ? null
  : notLoaded("This browser cannot read or solve puzzles.",
    "It has WebAssembly switched off, as in an iPhone’s Lockdown Mode. Open the app on another device.");

const DOWNLOAD = "It needs one download of about 5 MB.";
export const recognitionMissing = (raw) => notLoaded("Recognition could not load. Go online and try again.", DOWNLOAD, raw);
export const recognitionLoading = () => notLoaded("Recognition is still loading. Stay online and try again.", DOWNLOAD);
export const imagesMissing = (raw) => notLoaded("Image processing could not be loaded. Go online and try again, or reload the app.", "", raw);
export const solverMissing = (raw) => notLoaded("The solver could not be loaded. Check the connection and reload the app.", "", raw);
