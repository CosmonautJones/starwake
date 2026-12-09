// Render resolution per quality preset, kept apart from the renderer so it can be tested.

/** Ultra draws 1.5× the pixels each way, then the browser scales the image down (supersampling). */
export const ULTRA_SUPERSAMPLE = 1.5;
/** …but never more than this many pixels, so a 4K screen doesn't ask for 18 million. */
export const ULTRA_MAX_PIXELS = 10.5e6;

/**
 * Device pixel ratio for a preset, before dynamic resolution trims it.
 * Low draws at most 1 pixel per CSS pixel, Medium 1.25, High 1.75 (only reached on high-DPI
 * screens). Ultra supersamples on top of High, within the pixel budget, and never drops below
 * what High would draw.
 */
export function presetPixelRatio(quality, { dpr = 1, width = 1920, height = 1080 } = {}) {
  const high = quality === 'high' || quality === 'ultra';
  let base = Math.min(dpr, high ? 1.75 : quality === 'medium' ? 1.25 : 1);
  if (quality === 'ultra') {
    const px = Math.max(1, width * height);
    base = Math.max(base, Math.min(dpr * ULTRA_SUPERSAMPLE, Math.sqrt(ULTRA_MAX_PIXELS / px)));
  }
  return base;
}

/** The scene detail a preset uses: Ultra builds the High scene (its extra is resolution). */
export const sceneQuality = (quality) => (quality === 'ultra' ? 'high' : quality || 'high');
