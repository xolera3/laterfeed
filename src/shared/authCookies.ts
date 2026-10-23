/** The cookie candidates used by both authentication and support diagnostics. */
const SAPISID_COOKIE_NAMES = [
  '__Secure-3PAPISID',
  '__Secure-1PAPISID',
  '__Secure-PAPISID',
  'SAPISID',
  'APISID',
] as const;

export async function findSapisidCookie(): Promise<chrome.cookies.Cookie | null> {
  for (const name of SAPISID_COOKIE_NAMES) {
    const cookie = await chrome.cookies.get({ url: 'https://www.youtube.com', name });
    if (cookie?.value) return cookie;
  }
  return null;
}
