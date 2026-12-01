/** Optional watch alias; provider buttons keep their identity and delegation. */
(function(global) {
    'use strict';
    class WatchEntryController {
        constructor({ container, onWatch, onTorrent }) {
            this.container = container;
            this.doc = container.ownerDocument;
            this.onWatch = onWatch;
            this.onTorrent = onTorrent;
            this.cleanups = [];
        }
        text(key, fallback) { return global.PlayerLocale?.t(key, {}, fallback) || fallback; }

        ensure() {
            if (this.group) return;
            const doc = this.doc;
            this.anchor = doc.createComment('watch-source-location');
            this.container.before(this.anchor);
            const group = this.group = doc.createElement('div');
            group.id = 'watchEntryGroup';
            group.className = 'watch-entry-group';
            const button = (id, text) => {
                const node = doc.createElement('button');
                node.id = id; node.type = 'button'; node.textContent = text;
                node.className = 'watch-entry-button';
                group.append(node); return node;
            };
            this.watch = button('watchEntryBtn', 'Смотреть');
            this.toggle = button('sourcePopoverToggle', '');
            this.toggle.setAttribute('aria-label', 'Выбрать источник');
            this.toggle.setAttribute('aria-haspopup', 'dialog');
            this.toggle.setAttribute('aria-controls', 'sourcePopover');
            this.toggle.setAttribute('aria-expanded', 'false');
            // «Кинозал»: the toggle is the source pill, «Collaps ▾», in the picture.
            this.toggle.innerHTML = '<svg data-icon="SIGNAL" class="watch-entry-pill__icon" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 15.5V13.5M8 15.5V10.5M12 15.5V7.5M16 15.5V4.5"/></svg><span class="watch-entry-pill__label"></span><svg data-icon="CHEVRON_DOWN" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 7.5L10 12.5L15 7.5"/></svg>';
            this.torrent = button('torrentEntryBtn', 'Торрент');
            this.torrent.hidden = true;
            this.torrent.setAttribute('aria-controls', 'torrentSourcePanel');
            this.torrent.setAttribute('aria-expanded', 'false');
            const popover = this.popover = doc.createElement('div');
            popover.id = 'sourcePopover';
            popover.className = 'watch-source-popover popover-surface';
            popover.hidden = true;
            popover.setAttribute('role', 'dialog');
            popover.setAttribute('aria-label', 'Источники видео');
            group.append(popover);
            this.anchor.after(group);
            popover.append(this.container);
            // In the «Кинозал» shell the pill is the only way to the sources: the torrent and the
            // page's own dub choice move into its list.
            this.cinema = Boolean(this.container.closest?.('.cinema'));
            if (this.cinema) {
                group.classList.add('watch-entry-group--pill');
                // «Смотреть онлайн» over the sources; under them the torrent as its own card.
                this.heading = doc.createElement('div');
                this.heading.className = 'watch-source-popover__heading';
                this.heading.textContent = 'Смотреть онлайн';
                popover.prepend(this.heading);
                this.torrent.classList.add('watch-source-torrent');
                popover.append(this.torrent);
                const dub = doc.getElementById('sourceDubControl');
                if (dub) { this.dubHome = dub.parentElement; popover.append(dub); }
            }
            const listen = (target, name, callback) => {
                target.addEventListener(name, callback);
                this.cleanups.push(() => target.removeEventListener(name, callback));
            };
            const localeCleanup = global.PlayerLocale?.subscribe(() => this.sync(this.lastValue, this.lastOptions));
            if (localeCleanup) this.cleanups.push(localeCleanup);
            listen(this.watch, 'click', () => { this.close(false); this.onWatch(this.watch.dataset.aliasValue || null); });
            listen(this.torrent, 'click', () => { this.close(false); this.onTorrent(); });
            listen(this.toggle, 'click', () => this.popover.hidden ? this.open() : this.close(true));
            listen(this.toggle, 'keydown', event => {
                if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
                    event.preventDefault(); this.open(event.key === 'ArrowUp');
                }
            });
            listen(this.container, 'click', event => { if (event.target.closest('.source-btn')) this.close(true); });
            listen(doc, 'pointerdown', event => { if (!group.contains(event.target)) this.close(false); });
            listen(doc, 'focusin', event => { if (!group.contains(event.target)) this.close(false); });
            listen(doc.defaultView, 'resize', () => { if (!this.popover.hidden) this.align(); });
            listen(group, 'keydown', event => {
                if (this.popover.hidden) return;
                if (event.key === 'Escape') {
                    // The page's dialog stack listens further up and would close the player too.
                    event.preventDefault();
                    event.stopPropagation();
                    this.close(true);
                    return;
                }
                if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !this.popover.contains(event.target)) return;
                const buttons = this.buttons();
                if (!buttons.length) return;
                event.preventDefault();
                const index = buttons.indexOf(doc.activeElement);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
                    : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
                buttons[next].focus();
            });
        }

        buttons() { return [...this.container.querySelectorAll('.source-btn')].filter(node => !node.hidden && !node.disabled); }
        activeButton(value) {
            const all = [...this.container.querySelectorAll('.source-btn')];
            return all.find(node => node.classList.contains('active')) || all.find(node => node.dataset.value === value) || null;
        }
        /** «Скачать через торрент», or «Сменить раздачу» while a torrent plays: a card under the sources. */
        renderTorrentCard(isTorrent) {
            const title = isTorrent ? 'Сменить раздачу' : 'Скачать через торрент';
            // The best picture the film page's background release search found («До 4K, начнётся почти сразу»).
            const best = this.doc.querySelector('.hero-download-btn')?.dataset.quality || '';
            const hint = isTorrent ? 'Загрузка этой не пропадёт'
                : best ? `До ${best}, начнётся почти сразу` : 'Фильм начнёт играть почти сразу';
            if (this.torrent.dataset.title === title && this.torrent.dataset.hint === hint) return;
            this.torrent.dataset.title = title;
            this.torrent.dataset.hint = hint;
            const icons = global.Icons || {};
            this.torrent.innerHTML = `<span class="watch-source-torrent__icon">${icons.DOWNLOADS || ''}</span><b></b><small></small><span class="watch-source-torrent__chevron">${icons.CHEVRON_RIGHT || ''}</span>`;
            this.torrent.querySelector('b').textContent = title;
            this.torrent.querySelector('small').textContent = hint;
            this.torrent.setAttribute('aria-label', `${title}: ${hint}`);
        }
        /** The name on the playing source's button, without its state mark. */
        activeName(value) {
            const button = this.activeButton(value);
            if (!button) return '';
            return [...button.childNodes].filter(node => !node.classList?.contains('source-btn__state'))
                .map(node => node.textContent).join('').trim();
        }
        open(last = false) {
            if (this.cinema) this.renderTorrentCard(this.lastValue === 'mediaplayer:torrent');
            this.popover.hidden = false;
            this.align();
            this.toggle.setAttribute('aria-expanded', 'true');
            const buttons = this.buttons();
            (last ? buttons.at(-1) : buttons.find(node => node.classList.contains('active')) || buttons[0])?.focus();
        }
        align() {
            this.popover.style.left = '0px';
            const box = this.popover.getBoundingClientRect();
            const available = this.doc.defaultView.innerWidth - 20;
            const offset = box.right > available ? available - box.right : box.left < 20 ? 20 - box.left : 0;
            this.popover.style.left = `${offset}px`;
        }
        close(focus = false) {
            if (!this.popover || this.popover.hidden) return;
            this.popover.hidden = true;
            this.toggle.setAttribute('aria-expanded', 'false');
            if (focus) this.toggle.focus();
        }
        beforeRebuild() {
            const focused = this.doc.activeElement;
            this.focusedValue = this.container.contains(focused) ? focused.dataset.value : null;
        }
        sync(value, { torrentEligible = false, busy = false, sourceLocked = false } = {}) {
            this.lastValue = value;
            this.lastOptions = { torrentEligible, busy, sourceLocked };
            this.ensure();
            this.torrent.hidden = !torrentEligible;
            this.watch.textContent = busy ? this.text('watch_searching', 'Поиск источников…') : this.text('watch', 'Смотреть');
            const isTorrent = value === 'mediaplayer:torrent';
            if (this.cinema) this.renderTorrentCard(isTorrent);
            else this.torrent.textContent = this.text('torrent', 'Торрент');
            this.toggle.setAttribute('aria-label', this.text('choose_source', 'Выбрать источник'));
            this.popover.setAttribute('aria-label', this.text('video_sources', 'Источники видео'));
            this.watch.setAttribute('aria-busy', String(busy));
            this.watch.disabled = busy;
            this.toggle.disabled = sourceLocked;
            this.torrent.disabled = sourceLocked;
            if (sourceLocked) {
                const focusedInside = this.popover.contains(this.doc.activeElement);
                this.close(false);
                if (focusedInside) this.watch.focus();
            }
            this.torrent.setAttribute('aria-pressed', String(isTorrent));
            this.watch.setAttribute('aria-pressed', String(!isTorrent && Boolean(value)));
            const pillName = isTorrent ? this.text('torrent', 'Торрент') : this.activeName(value);
            const pillLabel = this.toggle.querySelector('.watch-entry-pill__label');
            // «Collaps · 1080p»: the height that source really played for this title, when known.
            const quality = isTorrent ? '' : this.activeButton(value)?.dataset.quality || '';
            // While a torrent plays, the panel names its copy there («Торрент · 2160p»).
            if (pillLabel && !isTorrent) delete pillLabel.dataset.torrentLabel;
            if (pillLabel && !(isTorrent && pillLabel.dataset.torrentLabel)) {
                pillLabel.textContent = [pillName || this.text('source', 'Источник'), quality].filter(Boolean).join(' · ');
            }
            if (!isTorrent && this.buttons().some(node => node.dataset.value === value)) this.watch.dataset.aliasValue = value;
            else if (!this.buttons().some(node => node.dataset.value === this.watch.dataset.aliasValue)) delete this.watch.dataset.aliasValue;
            if (!this.popover.hidden && this.focusedValue) {
                (this.buttons().find(node => node.dataset.value === this.focusedValue) || this.buttons()[0] || this.toggle).focus();
            }
            this.focusedValue = null;
        }
        destroy() {
            this.cleanups.splice(0).forEach(cleanup => cleanup());
            if (this.anchor?.parentNode) this.anchor.after(this.container);
            const dub = this.doc.getElementById('sourceDubControl');
            if (this.dubHome && dub) this.dubHome.append(dub);
            this.group?.remove(); this.anchor?.remove();
            this.group = null;
        }
    }
    global.WatchEntryController = WatchEntryController;
})(typeof window !== 'undefined' ? window : globalThis);
