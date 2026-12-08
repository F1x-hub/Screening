/** Small helpers shared by the den (CatDen), the puppet (CatPuppet) and the silhouette (CatPeek). */

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const between = (low, high) => low + Math.random() * (high - low);

/** Easings over 0–1. */
export const easeOut = k => 1 - (1 - k) ** 3;
export const easeIn = k => k * k;
export const easeInOut = k => (k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2);
/** 0 at both ends, 1 in the middle: a jump's height. */
export const arc = k => Math.sin(k * Math.PI);
