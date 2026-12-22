export function syncEditorScroll(source, preview) {
    const expected = new WeakMap();
    function sync(from, to) {
        const pending = expected.get(from);
        expected.delete(from);
        if (pending !== undefined && Math.abs(pending - from.scrollTop) < 1)
            return;
        const range = from.scrollHeight - from.clientHeight;
        const ratio = range > 0 ? from.scrollTop / range : 0;
        const position = ratio * Math.max(0, to.scrollHeight - to.clientHeight);
        if (Math.abs(to.scrollTop - position) < 1)
            return;
        to.scrollTop = position;
        expected.set(to, to.scrollTop);
    }
    source.addEventListener('scroll', () => sync(source, preview), { passive: true });
    preview.addEventListener('scroll', () => sync(preview, source), { passive: true });
}
