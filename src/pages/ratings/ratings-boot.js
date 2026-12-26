/**
 * The filters stand as the user left them from the first picture on. Without a choice of
 * theirs the panel is open, and folded in a narrow window (ratings.css).
 */
(() => {
    const section = document.querySelector('.filters-section');
    const saved = localStorage.getItem('ratingsFiltersCollapsed');
    const isOpen = saved ? saved !== 'true' : !matchMedia('(max-width: 640px)').matches;
    if (saved) section.classList.add(isOpen ? 'expanded' : 'collapsed');
    document.getElementById('toggleFiltersBtn').setAttribute('aria-expanded', String(isOpen));
})();
