export let vendor;
export async function loadVendor() { try {
    const path = '/assets/vendor/editor.js';
    vendor = await import(path);
    return true;
}
catch {
    return false;
} }
