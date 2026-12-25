/** The toolbar icon of the extension, for the background worker. */
const IconUtils = {
    /**
     * Get the icon path for the specified theme and size
     * @param {string} theme - 'light' or 'dark'
     * @param {number} size - 16, 48, or 128
     * @returns {string} - Relative path to the icon
     */
    getIconPath: (theme, size) => {
        // Default to white/standard if not light theme
        if (theme !== 'light') {
            return `/src/shared/assets/icons/app/icon${size}-white.png`;
        }
        return `/src/shared/assets/icons/app/icon${size}-black.png`;
    },

    /**
     * Update the toolbar icon for the browser's own mode (not the extension's theme)
     * @param {string} theme - 'light' or 'dark'
     */
    updateExtensionIcon: (theme) => {
        if (typeof chrome === 'undefined' || !chrome.action) return;

        const path = {
            16: IconUtils.getIconPath(theme, 16),
            48: IconUtils.getIconPath(theme, 48),
            128: IconUtils.getIconPath(theme, 128)
        };

        chrome.action.setIcon({ path: path }, () => {
            if (chrome.runtime.lastError) {
                console.warn('Failed to set icon:', chrome.runtime.lastError);
            }
        });
    }
};

if (typeof module !== 'undefined' && module.exports) module.exports = IconUtils;
else self.IconUtils = IconUtils;
