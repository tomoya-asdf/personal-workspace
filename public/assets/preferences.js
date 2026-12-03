export function readPreference(key) {
    try {
        return localStorage.getItem('workspace.' + key);
    }
    catch {
        return null;
    }
}
export function savePreference(key, value) {
    try {
        localStorage.setItem('workspace.' + key, value);
    }
    catch { /* The current page still uses the preference. */ }
}
