// A random key for this browser, so Printer (print-shop) accounts can be limited to the
// computers a super admin approved. Sent when signing in and with Print queue requests;
// the server keeps only a hash of it. Clearing the browser's site data makes a new key,
// which then needs approving again.
const STORAGE_KEY = "dsg_printer_device_key";

export function printerDeviceKey() {
  try {
    let key = window.localStorage.getItem(STORAGE_KEY);
    if (!/^[a-f0-9]{64}$/.test(key || "")) {
      const bytes = new Uint8Array(32);
      window.crypto.getRandomValues(bytes);
      key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      window.localStorage.setItem(STORAGE_KEY, key);
    }
    return key;
  } catch {
    return "";
  }
}

export const printerDeviceHeaders = () => ({ "X-Printer-Device": printerDeviceKey() });
