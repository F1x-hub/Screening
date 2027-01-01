/**
 * Shared component for displaying an enlarged image or gallery in a modal overlay (lightbox).
 *
 * Every picture sits in one stage of a fixed size, whatever its own proportions: the
 * picture is contained in it over a blurred copy of itself. A click on the stage's left
 * or right half goes back or forward and never closes, so quick clicks in one spot keep
 * paging even when the next picture is smaller. Only the dimmed area outside the stage,
 * the close button and Esc close the lightbox.
 */
class ImageLightbox {
    static images = [];
    static currentIndex = 0;
    static imageGeneration = 0;
    static imageAnimation = null;
    static previousImage = null;

    /**
     * Extracts a valid image URL string from various input formats (string, object with url/previewUrl/src/image).
     * @param {string|object} item 
     * @returns {string}
     */
    static _normalizeUrl(item) {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
            return (item.url || item.previewUrl || item.src || item.image || (item.poster && item.poster.url) || (item.backdrop && item.backdrop.url) || '').trim();
        }
        return '';
    }

    /**
     * Shows the image or gallery in a lightbox modal.
     * @param {string|object|Array<string|object>} urlOrUrls - The URL of the image or array of URLs/objects to display.
     * @param {number} initialIndex - Starting index in the array.
     */
    static show(urlOrUrls, initialIndex = 0) {
        if (!urlOrUrls) return;

        if (Array.isArray(urlOrUrls)) {
            this.images = urlOrUrls.map(item => this._normalizeUrl(item)).filter(Boolean);
            this.currentIndex = Math.max(0, Math.min(initialIndex, this.images.length - 1));
        } else {
            const url = this._normalizeUrl(urlOrUrls);
            this.images = url ? [url] : [];
            this.currentIndex = 0;
        }

        if (this.images.length === 0) return;

        const viewer = document.getElementById('shared-image-lightbox-overlay') || this.build();
        viewer.setAttribute('aria-label', this.text('title'));
        for (const button of viewer.querySelectorAll('button')) button.title = this.text(button.dataset.text);
        this.updateDisplay(false);
        if (!viewer.open) viewer.showModal();
    }

    static text(key) {
        return window.i18n?.get(`image_viewer.${key}`) || '';
    }

    /** A native dialog: the browser keeps Tab in it, closes it on Esc and gives the focus back. */
    static build() {
        const viewer = document.createElement('dialog');
        viewer.id = 'shared-image-lightbox-overlay';
        viewer.className = 'image-lightbox-overlay';
        viewer.innerHTML = `
            <div id="shared-image-lightbox-stage" class="image-lightbox-stage"><img id="shared-image-lightbox-image" class="image-lightbox-image" alt=""></div>
            <div id="shared-image-lightbox-counter" class="image-lightbox-counter"></div>
            <button type="button" class="image-lightbox-close" data-text="close"><svg data-icon="CLOSE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5L15 15M15 5L5 15"/></svg></button>
            <button type="button" id="shared-image-lightbox-prev" class="image-lightbox-nav prev" data-text="previous"><svg data-icon="CHEVRON_LEFT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg></button>
            <button type="button" id="shared-image-lightbox-next" class="image-lightbox-nav next" data-text="next"><svg data-icon="CHEVRON_RIGHT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg></button>`;
        document.body.append(viewer);
        const stage = viewer.querySelector('.image-lightbox-stage');

        viewer.addEventListener('mousedown', event => { if (event.target === viewer) viewer.close(); });
        viewer.querySelector('.image-lightbox-close').addEventListener('click', () => viewer.close());
        viewer.querySelector('.prev').addEventListener('click', () => this.prev());
        viewer.querySelector('.next').addEventListener('click', () => this.next());
        viewer.addEventListener('close', () => {
            this.imageGeneration++;
            this.clearImageMotion();
        });
        viewer.addEventListener('keydown', event => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
            // The page behind has arrows of its own: a minimised player seeks with them.
            event.stopPropagation();
            if (event.key === 'ArrowRight') this.next();
            else this.prev();
        });

        // Directional cursor and tooltip over the stage's halves
        stage.addEventListener('mousemove', event => {
            const isGallery = this.images.length > 1;
            const isRight = this.isRightHalf(stage, event.clientX);
            stage.style.cursor = !isGallery ? 'var(--cursor-default, default)' : isRight ? 'e-resize' : 'w-resize';
            stage.title = isGallery ? this.text(isRight ? 'next' : 'previous') : '';
        });
        // A click on the stage's left/right half pages; the stage never closes the
        // viewer, so the area under the pointer is the same from photo to photo.
        stage.addEventListener('click', event => {
            if (this.isRightHalf(stage, event.clientX)) this.next();
            else this.prev();
        });

        // Swipes on a touch screen
        let touch = null;
        viewer.addEventListener('touchstart', event => { touch = event.changedTouches?.[0] || null; }, { passive: true });
        viewer.addEventListener('touchend', event => {
            const end = event.changedTouches?.[0];
            if (!end || !touch) return;
            const across = end.clientX - touch.clientX;
            if (Math.abs(across) <= 40 || Math.abs(across) <= Math.abs(end.clientY - touch.clientY)) return;
            if (across < 0) this.next();
            else this.prev();
        }, { passive: true });
        return viewer;
    }

    static isRightHalf(stage, clientX) {
        const rect = stage.getBoundingClientRect();
        return clientX - rect.left > rect.width / 2;
    }

    /** The stage's blurred backdrop follows the picture shown in it. */
    static setAmbient(src) {
        const stage = document.getElementById('shared-image-lightbox-stage');
        if (!stage) return;
        if (src) stage.style.setProperty('--image-lightbox-ambient', `url(${JSON.stringify(String(src))})`);
        else stage.style.removeProperty('--image-lightbox-ambient');
    }

    static clearImageMotion() {
        this.imageAnimation?.cancel();
        this.imageAnimation = null;
        this.previousImage?.remove();
        this.previousImage = null;
    }

    static updateDisplay(animate = false) {
        const img = document.getElementById('shared-image-lightbox-image');
        const counter = document.getElementById('shared-image-lightbox-counter');
        const prevBtn = document.getElementById('shared-image-lightbox-prev');
        const nextBtn = document.getElementById('shared-image-lightbox-next');

        if (img && this.images[this.currentIndex]) {
            const address = this.images[this.currentIndex];
            // While TMDB is out of reach the picture is asked for through the proxy at once.
            const nextSrc = window.Utils?.resolveTmdbImageUrl?.(address) || address;
            const generation = ++this.imageGeneration;
            this.clearImageMotion();
            const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            if (animate && !reduced && img.getAttribute('src') !== nextSrc) {
                const preload = new Image();
                let settled = false;
                const commit = () => {
                    if (settled) return;
                    settled = true;
                    if (generation !== this.imageGeneration || !img.isConnected) return;
                    if (!img.closest('dialog').open) return;
                    // Keep the old pixels while the new image decodes. The copy is
                    // purely visual and cannot retain navigation or focus; it fills
                    // the same stage, so it lines up with the new picture.
                    const old = img.cloneNode(false);
                    old.removeAttribute('id');
                    old.className = 'image-lightbox-crossfade';
                    old.setAttribute('aria-hidden', 'true');
                    img.src = nextSrc;
                    this.setAmbient(nextSrc);
                    if (typeof img.animate !== 'function'
                        || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
                    img.parentElement.appendChild(old);
                    this.previousImage = old;
                    const styles = getComputedStyle(img);
                    const options = {
                        duration: parseFloat(styles.getPropertyValue('--motion-duration-menu')) || 160,
                        easing: styles.getPropertyValue('--motion-ease-out').trim() || 'ease-out'
                    };
                    const animation = img.animate([{ opacity: 0 }, { opacity: 1 }], options);
                    this.imageAnimation = animation;
                    const outgoing = old.animate([{ opacity: 1 }, { opacity: 0 }], options);
                    outgoing.finished.catch(() => {}).then(() => old.remove());
                    animation.finished.catch(() => {}).then(() => {
                        if (this.imageAnimation === animation) this.imageAnimation = null;
                        if (this.previousImage === old) this.previousImage = null;
                        old.remove();
                    });
                };
                preload.onload = () => {
                    if (typeof preload.decode === 'function') {
                        preload.decode().catch(() => {}).then(commit);
                    } else commit();
                };
                preload.onerror = commit;
                preload.src = nextSrc;
                if (preload.complete) {
                    if (preload.naturalWidth) preload.onload();
                    else commit();
                }
            } else {
                img.src = nextSrc;
                this.setAmbient(nextSrc);
            }
        }

        const isMultiple = this.images.length > 1;
        if (counter) {
            counter.hidden = !isMultiple;
            counter.textContent = `${this.currentIndex + 1} / ${this.images.length}`;
        }
        if (prevBtn) prevBtn.hidden = !isMultiple;
        if (nextBtn) nextBtn.hidden = !isMultiple;
    }

    static next() {
        if (this.images.length <= 1) return;
        this.currentIndex = (this.currentIndex + 1) % this.images.length;
        this.updateDisplay(true);
    }

    static prev() {
        if (this.images.length <= 1) return;
        this.currentIndex = (this.currentIndex - 1 + this.images.length) % this.images.length;
        this.updateDisplay(true);
    }
}

// Make it available globally
window.ImageLightbox = ImageLightbox;
