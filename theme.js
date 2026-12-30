// Applies the saved theme before the popup paints, so it never flashes.
try {
    const theme = localStorage.getItem('timeshift-theme');
    if (theme === 'light' || theme === 'dark') {
        document.documentElement.dataset.theme = theme;
    }
} catch {
    // Storage unavailable: the system theme applies.
}
