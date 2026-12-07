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

        let overlay = document.getElementById('shared-image-lightbox-overlay');
        
        // Create the overlay and its contents if it doesn't exist
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'shared-image-lightbox-overlay';
            overlay.className = 'image-lightbox-overlay';
            
            const stage = document.createElement('div');
            stage.id = 'shared-image-lightbox-stage';
            stage.className = 'image-lightbox-stage';

            const img = document.createElement('img');
            img.id = 'shared-image-lightbox-image';
            img.className = 'image-lightbox-image';
            img.alt = '';
            stage.appendChild(img);

            const counter = document.createElement('div');
            counter.id = 'shared-image-lightbox-counter';
            counter.className = 'image-lightbox-counter';
            
            const closeBtn = document.createElement('button');
            closeBtn.className = 'image-lightbox-close';
            closeBtn.innerHTML = '<svg data-icon="CLOSE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5L15 15M15 5L5 15"/></svg>';
            closeBtn.setAttribute('title', 'Закрыть (Esc)');

            const prevBtn = document.createElement('button');
            prevBtn.id = 'shared-image-lightbox-prev';
            prevBtn.className = 'image-lightbox-nav prev';
            prevBtn.innerHTML = '<svg data-icon="CHEVRON_LEFT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg>';
            prevBtn.setAttribute('title', 'Предыдущее фото (←)');

            const nextBtn = document.createElement('button');
            nextBtn.id = 'shared-image-lightbox-next';
            nextBtn.className = 'image-lightbox-nav next';
            nextBtn.innerHTML = '<svg data-icon="CHEVRON_RIGHT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg>';
            nextBtn.setAttribute('title', 'Следующее фото (→)');
            
            overlay.appendChild(stage);
            overlay.appendChild(counter);
            overlay.appendChild(closeBtn);
            overlay.appendChild(prevBtn);
            overlay.appendChild(nextBtn);
            document.body.appendChild(overlay);
            
            const closeLightbox = () => {
                ImageLightbox.imageGeneration++;
                ImageLightbox.clearImageMotion();
                overlay.classList.remove('visible');
                overlay.inert = true;
                overlay.setAttribute('aria-hidden', 'true');
            };
            
            closeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeLightbox();
            });

            prevBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                ImageLightbox.prev();
            });

            nextBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                ImageLightbox.next();
            });

            // Directional cursor and tooltip over the stage's halves
            stage.addEventListener('mousemove', (e) => {
                if (ImageLightbox.images.length <= 1) {
                    stage.style.cursor = 'var(--cursor-default, default)';
                    stage.removeAttribute('title');
                    return;
                }
                const isRight = ImageLightbox.isRightHalf(stage, e.clientX);
                stage.style.cursor = isRight ? 'e-resize' : 'w-resize';
                stage.setAttribute('title', isRight ? 'Следующее фото (→)' : 'Предыдущее фото (←)');
            });

            // A click on the stage's left/right half pages; the stage never closes the
            // lightbox, so the area under the pointer is the same from photo to photo.
            stage.addEventListener('click', (e) => {
                e.stopPropagation();
                if (ImageLightbox.images.length <= 1) return;
                if (ImageLightbox.isRightHalf(stage, e.clientX)) {
                    ImageLightbox.next();
                } else {
                    ImageLightbox.prev();
                }
            });

            // Touch swipe gesture support for mobile / touch devices
            let touchStartX = 0;
            let touchStartY = 0;
            overlay.addEventListener('touchstart', (e) => {
                if (e.changedTouches && e.changedTouches[0]) {
                    touchStartX = e.changedTouches[0].clientX;
                    touchStartY = e.changedTouches[0].clientY;
                }
            }, { passive: true });

            overlay.addEventListener('touchend', (e) => {
                if (e.changedTouches && e.changedTouches[0]) {
                    const diffX = e.changedTouches[0].clientX - touchStartX;
                    const diffY = e.changedTouches[0].clientY - touchStartY;
                    if (Math.abs(diffX) > 40 && Math.abs(diffX) > Math.abs(diffY)) {
                        if (diffX < 0) {
                            ImageLightbox.next();
                        } else {
                            ImageLightbox.prev();
                        }
                    }
                }
            }, { passive: true });
            
            // Close when clicking the dimmed area outside the stage
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) {
                    closeLightbox();
                }
            });
            
            // Keyboard navigation
            document.addEventListener('keydown', (e) => {
                if (!overlay.classList.contains('visible')) return;
                
                if (e.key === 'Escape') {
                    closeLightbox();
                } else if (e.key === 'ArrowRight') {
                    ImageLightbox.next();
                } else if (e.key === 'ArrowLeft') {
                    ImageLightbox.prev();
                }
            });
        }
        
        ImageLightbox.updateDisplay(false);
        
        overlay.inert = false;
        overlay.setAttribute('aria-hidden', 'false');
        overlay.classList.add('visible');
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
            const nextSrc = this.images[this.currentIndex];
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
                    const overlay = img.closest('.image-lightbox-overlay');
                    if (!overlay?.classList.contains('visible')) return;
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
            counter.style.display = isMultiple ? 'block' : 'none';
            counter.textContent = `${this.currentIndex + 1} / ${this.images.length}`;
        }
        if (prevBtn) prevBtn.style.display = isMultiple ? 'flex' : 'none';
        if (nextBtn) nextBtn.style.display = isMultiple ? 'flex' : 'none';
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
