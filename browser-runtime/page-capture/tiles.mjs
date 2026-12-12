// The last browser viewport may overlap earlier tiles when scrolling reaches the bottom.
export function cropTile(top, imageHeight, covered, pageHeight) {
  if (top > covered) throw new Error('The page jumped while scrolling.');
  const first = Math.max(top, covered);
  const end = Math.min(top + imageHeight, pageHeight);
  return end > first ? {sourceY: first - top, targetY: first, height: end - first} : null;
}
