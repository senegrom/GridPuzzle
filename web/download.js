// The app on an iPhone's Home Screen. (One in a Mac's Dock calls itself
// standalone too, but has no touch screen.)
export const onHomeScreen = () => navigator.standalone === true && navigator.maxTouchPoints > 0;

// Every Blob the app saves goes through here, as a rule through one link. A
// download prompt (iOS) can fetch the object URL well after the click, so an
// owned URL is revoked a minute later, not after a few seconds. A caller that
// already keeps a URL for the same Blob (the saved-picture preview) passes it
// and keeps ownership.
export const DOWNLOAD_URL_LIFETIME = 60000;

export function downloadBlob(blob, name, url = null) {
  if (onHomeScreen() && share(new File([blob], name, { type: blob.type }))) return;
  const owned = !url, href = url ?? URL.createObjectURL(blob), link = document.createElement("a");
  link.href = href; link.download = name; link.click();
  if (owned) setTimeout(() => URL.revokeObjectURL(href), DOWNLOAD_URL_LIFETIME);
}
// On the Home Screen iOS shows a page of its own for a download in place of the
// app, often without a way back (WebKit bugs 290847 and 236943). The share sheet
// saves the file too ("Save to Files", "Save Image") and leaves the app open.
function share(file) {
  const files = [file];
  if (!navigator.canShare?.({ files })) return false;
  navigator.share({ files }).catch((error) => {
    // Closed without saving, or still open from the last tap. Else iOS wants
    // another tap: it opens the sheet only within five seconds of one.
    if (!["AbortError", "InvalidStateError"].includes(error.name))
      alert("The file is not saved yet. Tap the button once more.");
  });
  return true;
}
