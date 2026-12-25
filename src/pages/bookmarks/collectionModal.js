/**
 * Bookmarks: the dialog that creates a collection or renames it and changes its icon.
 * The logic is the old page's (name up to 50 characters, general icons then franchise tiles
 * grouped like `CollectionIcons.GROUPS`, an unusable stored icon starts from the first one);
 * only the look moved into `bookmarks.css` (`.bm-dialog`).
 */

// The general icons, in the order the picker has always shown them.
const DEFAULT_ICONS = [
    '<svg data-icon="MOVIE_CLAPPER" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2.27 3.28L5.78 2.47L5.12 6.73L2.2 7.4L1.53 4.48Q1.3 3.5 2.27 3.28ZM7.54 2.06L11.04 1.25L10.38 5.51L6.88 6.32ZM12.8 0.85L15.92 0.13Q16.89 -0.1 17.12 0.88L17.79 3.8L12.14 5.11Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9H17V15A2 2 0 0 1 15 17H5A2 2 0 0 1 3 15Z"/></svg>',
    '<svg data-icon="MUSIC_CARD" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.4 12.6V6.4H13"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M8.8 10.7A2.1 2.1 0 1 0 8.8 14.9A2.1 2.1 0 1 0 8.8 10.7Z"/></svg>',
    '<svg data-icon="PLAY_BOX" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M8 7.2C8 6.6 8.7 6.2 9.2 6.6L13 9.3C13.5 9.7 13.5 10.3 13 10.7L9.2 13.4C8.7 13.8 8 13.4 8 12.8Z"/></svg>',
    '<svg data-icon="SEARCH" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 3A6 6 0 1 0 9 15A6 6 0 1 0 9 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M9 3L9 15C12.32 15 15 12.31 15 9C15 5.69 12.32 3 9 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M13.6 13.6L17.6 17.6"/></svg>',
    '<svg data-icon="WATCHED" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6.6 10.2L9 12.6L13.4 7.6"/></svg>',
    '<svg data-icon="RATED" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M10 2.3L12.59 7.14L17.99 8.1L14.18 12.06L14.94 17.5L10 15.1L5.06 17.5L5.82 12.06L2.01 8.1L7.41 7.14Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2.31L10 15.1L14.94 17.5L14.18 12.06L17.99 8.1L12.59 7.14L10 2.31Z"/></svg>',
    '<svg data-icon="CALENDAR" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V8H2V6A3 3 0 0 1 5 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 1H7V4H5ZM13 1H15V4H13Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 8V15A2 2 0 0 0 5 17H15A2 2 0 0 0 17 15V8"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M11.75 11H13.25A0.75 0.75 0 0 1 14 11.75V13.25A0.75 0.75 0 0 1 13.25 14H11.75A0.75 0.75 0 0 1 11 13.25V11.75A0.75 0.75 0 0 1 11.75 11Z"/></svg>',
    '<svg data-icon="USER" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2A4 4 0 1 0 10 10A4 4 0 1 0 10 2Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 12C13.6 12 16 13.8 16.6 16.2C16.7 16.7 16.4 17 15.9 17H4.1C3.6 17 3.3 16.7 3.4 16.2C4 13.8 6.4 12 10 12Z"/></svg>',
    '<svg data-icon="TARGET" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 0 10 17A7 7 0 1 0 10 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7A3 3 0 1 0 10 13A3 3 0 1 0 10 7Z"/></svg>',
    '<svg data-icon="MESSAGE" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 3H15A2 2 0 0 1 17 5V11A2 2 0 0 1 15 13H9.4L5.4 16.6V13H5A2 2 0 0 1 3 11V5A2 2 0 0 1 5 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.8 6.8A1.2 1.2 0 1 0 6.8 9.2A1.2 1.2 0 1 0 6.8 6.8ZM10 6.8A1.2 1.2 0 1 0 10 9.2A1.2 1.2 0 1 0 10 6.8ZM13.2 6.8A1.2 1.2 0 1 0 13.2 9.2A1.2 1.2 0 1 0 13.2 6.8Z"/></svg>',
    '<svg data-icon="CHART_BARS" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4 10H6A1 1 0 0 1 7 11V16A1 1 0 0 1 6 17H4A1 1 0 0 1 3 16V11A1 1 0 0 1 4 10ZM9 3H11A1 1 0 0 1 12 4V16A1 1 0 0 1 11 17H9A1 1 0 0 1 8 16V4A1 1 0 0 1 9 3ZM14 7H16A1 1 0 0 1 17 8V16A1 1 0 0 1 16 17H14A1 1 0 0 1 13 16V8A1 1 0 0 1 14 7Z"/></svg>',
    '<svg data-icon="SMILE" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 3H12A5 5 0 0 1 17 8V12A5 5 0 0 1 12 17H8A5 5 0 0 1 3 12V8A5 5 0 0 1 8 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7.4 6.7A1.3 1.3 0 1 0 7.4 9.3A1.3 1.3 0 1 0 7.4 6.7ZM12.6 6.7A1.3 1.3 0 1 0 12.6 9.3A1.3 1.3 0 1 0 12.6 6.7ZM6.4 11H13.6A3.6 3.6 0 0 1 6.4 11Z"/></svg>',
    '<svg data-icon="TV" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6.6 2L10 5L13.4 2"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 6H15A2 2 0 0 1 17 8V15A2 2 0 0 1 15 17H5A2 2 0 0 1 3 15V8A2 2 0 0 1 5 6Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M12 6H15A2 2 0 0 1 17 8V15A2 2 0 0 1 15 17H12ZM14.6 8.4A1 1 0 1 0 14.6 10.4A1 1 0 1 0 14.6 8.4ZM14.6 11.8A1 1 0 1 0 14.6 13.8A1 1 0 1 0 14.6 11.8Z"/></svg>',
    '<svg data-icon="INFO" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 10V13.4"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 5.5A1.3 1.3 0 1 0 10 8.1A1.3 1.3 0 1 0 10 5.5Z"/></svg>',
    '<svg data-icon="SETTINGS" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10.58 1.22C10.96 1.25 11.41 1.12 11.58 2.04C11.76 2.97 11.88 3.57 12.13 3.71C12.39 3.85 12.66 3.96 12.94 4.04C13.22 4.13 13.73 3.78 14.51 3.25C15.29 2.73 15.51 3.14 15.8 3.38C16.1 3.63 16.37 3.9 16.62 4.2C16.86 4.49 17.27 4.71 16.75 5.49C16.22 6.27 15.87 6.78 15.96 7.06C16.04 7.34 16.15 7.61 16.29 7.87C16.43 8.12 17.03 8.24 17.96 8.42C18.88 8.59 18.75 9.04 18.78 9.42C18.82 9.81 18.82 10.19 18.78 10.58C18.75 10.96 18.88 11.41 17.96 11.58C17.03 11.76 16.43 11.88 16.29 12.13C16.15 12.39 16.04 12.66 15.96 12.94C15.87 13.22 16.22 13.73 16.75 14.51C17.27 15.29 16.86 15.51 16.62 15.8C16.37 16.1 16.1 16.37 15.8 16.62C15.51 16.86 15.29 17.27 14.51 16.75C13.73 16.22 13.22 15.87 12.94 15.96C12.66 16.04 12.39 16.15 12.13 16.29C11.88 16.43 11.76 17.03 11.58 17.96C11.41 18.88 10.96 18.75 10.58 18.78C10.19 18.82 9.81 18.82 9.42 18.78C9.04 18.75 8.59 18.88 8.42 17.96C8.24 17.03 8.12 16.43 7.87 16.29C7.61 16.15 7.34 16.04 7.06 15.96C6.78 15.87 6.27 16.22 5.49 16.75C4.71 17.27 4.49 16.86 4.2 16.62C3.9 16.37 3.63 16.1 3.38 15.8C3.14 15.51 2.73 15.29 3.25 14.51C3.78 13.73 4.13 13.22 4.04 12.94C3.96 12.66 3.85 12.39 3.71 12.13C3.57 11.88 2.97 11.76 2.04 11.58C1.12 11.41 1.25 10.96 1.22 10.58C1.18 10.19 1.18 9.81 1.22 9.42C1.25 9.04 1.12 8.59 2.04 8.42C2.97 8.24 3.57 8.12 3.71 7.87C3.85 7.61 3.96 7.34 4.04 7.06C4.13 6.78 3.78 6.27 3.25 5.49C2.73 4.71 3.14 4.49 3.38 4.2C3.63 3.9 3.9 3.63 4.2 3.38C4.49 3.14 4.71 2.73 5.49 3.25C6.27 3.78 6.78 4.13 7.06 4.04C7.34 3.96 7.61 3.85 7.87 3.71C8.12 3.57 8.24 2.97 8.42 2.04C8.59 1.12 9.04 1.25 9.42 1.22C9.81 1.18 10.19 1.18 10.58 1.22ZM10 6.8A3.2 3.2 0 1 0 10 13.2A3.2 3.2 0 1 0 10 6.8Z"/></svg>',
    '<svg data-icon="FILTER" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 4H17L12 10.4V16L8 14V10.4Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 4L10 15L12 16L12 10.4L17 4L10 4Z"/></svg>',
    '<svg data-icon="VIDEO_CAMERA" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5H10A2 2 0 0 1 12 7V13A2 2 0 0 1 10 15H5A2 2 0 0 1 3 13V7A2 2 0 0 1 5 5Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M13 9L17 6.3A.7 .7 0 0 1 18 6.9V13.1A.7 .7 0 0 1 17 13.7L13 11Z"/></svg>',
    '<svg data-icon="NOTE" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 15V5L16 3.4V13"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6 12A3 3 0 1 0 6 18A3 3 0 1 0 6 12ZM14 10A3 3 0 1 0 14 16A3 3 0 1 0 14 10Z"/></svg>',
    '<svg data-icon="BUILDING" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4 2H10A2 2 0 0 1 12 4V16A2 2 0 0 1 10 18H4A2 2 0 0 1 2 16V4A2 2 0 0 1 4 2ZM5.4 5H6.6A0.4 0.4 0 0 1 7 5.4V6.6A0.4 0.4 0 0 1 6.6 7H5.4A0.4 0.4 0 0 1 5 6.6V5.4A0.4 0.4 0 0 1 5.4 5ZM8.4 5H9.6A0.4 0.4 0 0 1 10 5.4V6.6A0.4 0.4 0 0 1 9.6 7H8.4A0.4 0.4 0 0 1 8 6.6V5.4A0.4 0.4 0 0 1 8.4 5ZM5.4 9H6.6A0.4 0.4 0 0 1 7 9.4V10.6A0.4 0.4 0 0 1 6.6 11H5.4A0.4 0.4 0 0 1 5 10.6V9.4A0.4 0.4 0 0 1 5.4 9ZM8.4 9H9.6A0.4 0.4 0 0 1 10 9.4V10.6A0.4 0.4 0 0 1 9.6 11H8.4A0.4 0.4 0 0 1 8 10.6V9.4A0.4 0.4 0 0 1 8.4 9ZM6 14H8A0 0 0 0 1 8 14V18A0 0 0 0 1 8 18H6A0 0 0 0 1 6 18V14A0 0 0 0 1 6 14Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 8H15A2 2 0 0 1 17 10V17H13"/></svg>',
    '<svg data-icon="LIST_NUMBERED" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M3 4L4.4 3V8M3 12.6A1.4 1.4 0 0 1 5.6 13.4C5.6 14.4 3 15.4 3 17H6"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 5H17M10 15H17"/></svg>'
];

/**
 * Opens the dialog. Resolves with the saved collection (or `true` after an edit), or null
 * when it was closed without saving.
 * @param {{ collection?: object|null, collectionService: object, t: (key: string, fallback: string) => string }} options
 */
export function openCollectionModal({ collection = null, collectionService, t }) {
    const escape = text => Utils.escapeHtml(String(text ?? ''));
    const isEdit = Boolean(collection);
    const dialog = document.createElement('dialog');
    dialog.className = 'modal bm-dialog';
    dialog.setAttribute('closedby', 'any');
    dialog.setAttribute('aria-labelledby', 'bmDialogTitle');
    dialog.innerHTML = `
        <form method="dialog" class="bm-dialog__form">
            <header class="modal-header">
                <h2 class="modal-title" id="bmDialogTitle">${escape(isEdit ? t('bookmarks.collection_modal.edit_title', 'Коллекция') : t('bookmarks.collection_modal.create_title', 'Новая коллекция'))}</h2>
                <button type="button" class="modal-close" data-close aria-label="${escape(t('bookmarks.collection_modal.close', 'Закрыть'))}">${window.Icons?.CLOSE || '×'}</button>
            </header>
            <div class="modal-body modal-body--form">
            <label class="form-group">
                <span class="form-label">${escape(t('bookmarks.collection_modal.name', 'Название'))}</span>
                <input class="form-input" type="text" name="name" maxlength="50" required autocomplete="off"
                       value="${escape(collection?.name || '')}"
                       placeholder="${escape(t('bookmarks.collection_modal.name_placeholder', 'Например, Комедии 90-х'))}">
                <small class="form-hint"><span data-count>0</span>/50</small>
            </label>
            <div class="form-group">
                <span class="form-label">${escape(t('bookmarks.collection_modal.icon', 'Иконка'))}</span>
                <div class="bm-icons" role="radiogroup" aria-label="${escape(t('bookmarks.collection_modal.icon', 'Иконка'))}"></div>
            </div>
            <p class="form-error" role="alert" hidden></p>
            </div>
            <footer class="modal-footer">
                <button type="button" class="btn" data-close>${escape(t('bookmarks.collection_modal.cancel', 'Отмена'))}</button>
                <button type="submit" class="btn btn-primary" value="save">${escape(isEdit ? t('bookmarks.collection_modal.save', 'Сохранить') : t('bookmarks.collection_modal.create', 'Создать'))}</button>
            </footer>
        </form>`;
    document.body.appendChild(dialog);

    const form = dialog.querySelector('form');
    const nameInput = form.elements.name;
    const counter = dialog.querySelector('[data-count]');
    const errorLine = dialog.querySelector('.form-error');
    const iconsGrid = dialog.querySelector('.bm-icons');

    // Buttons point into this list by index: SVG markup does not survive a round trip
    // through an attribute (that is how collections got a truncated `<svg viewBox=` icon).
    const franchise = window.CollectionIcons?.FRANCHISE_ICONS || [];
    const gridIcons = [...DEFAULT_ICONS, ...franchise.map(item => item.svg)];
    let selected = collection && CollectionService.isUsableIcon(collection.icon) ? collection.icon : DEFAULT_ICONS[0];

    const iconButton = (icon, index, label = '', franchiseTile = false) => `
        <button type="button" role="radio" class="bm-icon-choice${franchiseTile ? ' bm-icon-choice--tile' : ''}" data-icon-index="${index}"
                aria-checked="${selected === icon}" ${label ? `title="${escape(label)}" aria-label="${escape(label)}"` : ''}>
            ${CollectionService.renderIconHtml(icon, { size: franchiseTile ? 38 : 24 })}
        </button>`;
    let html = DEFAULT_ICONS.map((icon, index) => iconButton(icon, index)).join('');
    if (franchise.length) {
        const groups = window.CollectionIcons?.GROUPS || [];
        const offset = DEFAULT_ICONS.length;
        html += [...groups, { id: null, label: t('bookmarks.collection_modal.other_group', 'Другие') }].map(group => {
            const items = franchise
                .map((item, index) => ({ item, index }))
                .filter(({ item }) => (group.id ? item.group === group.id : !groups.some(known => known.id === item.group)));
            if (!items.length) return '';
            return `<span class="bm-icons__group">${escape(t('bookmarks.collection_modal.franchises', 'Франшизы'))} · ${escape(group.label)}</span>`
                + items.map(({ item, index }) => iconButton(item.svg, offset + index, item.label, true)).join('');
        }).join('');
    }
    iconsGrid.innerHTML = html;

    iconsGrid.addEventListener('click', event => {
        const button = event.target.closest('.bm-icon-choice');
        if (!button) return;
        selected = gridIcons[Number(button.dataset.iconIndex)] ?? DEFAULT_ICONS[0];
        iconsGrid.querySelectorAll('.bm-icon-choice').forEach(choice => choice.setAttribute('aria-checked', String(choice === button)));
    });

    const updateCount = () => { counter.textContent = String(nameInput.value.length); };
    nameInput.addEventListener('input', updateCount);
    updateCount();

    return new Promise(resolve => {
        let result = null;
        const close = () => dialog.close();
        dialog.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', close));
        dialog.addEventListener('close', () => {
            Utils.removeAfterExit(dialog);
            resolve(result);
        });

        form.addEventListener('submit', async event => {
            event.preventDefault();
            const name = nameInput.value.trim();
            if (!name) {
                errorLine.textContent = t('bookmarks.collection_modal.name_required', 'Введите название');
                errorLine.hidden = false;
                return;
            }
            const submit = form.querySelector('[type="submit"]');
            submit.disabled = true;
            try {
                if (isEdit) {
                    await collectionService.updateCollection(collection.id, { name, icon: selected });
                    result = true;
                } else {
                    result = await collectionService.createCollection(name, selected);
                }
                close();
            } catch (error) {
                const taken = /already exists/i.test(error?.message || '');
                if (!taken) console.error('Bookmarks: could not save the collection', error);
                errorLine.textContent = taken
                    ? t('bookmarks.collection_modal.duplicate', 'Коллекция с таким названием уже есть')
                    : t('bookmarks.collection_modal.save_error', 'Не удалось сохранить коллекцию');
                errorLine.hidden = false;
            } finally {
                submit.disabled = false;
            }
        });

        dialog.showModal();
        nameInput.focus();
    });
}
