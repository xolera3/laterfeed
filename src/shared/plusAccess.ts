/**
 * The extension cannot grant Plus until server receipts and their verification are
 * integrated. UI and shortcuts share this closed boundary; storage flags and the
 * studio's simulated access are deliberately not consulted.
 */
export function hasVerifiedPlusAccess(): boolean {
  return false;
}
