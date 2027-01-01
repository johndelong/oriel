/**
 * Google sign-in in the Android app, as Capacitor exposes it to this page.
 * Absent in an ordinary browser, which goes through Google's own page.
 */
interface OrielGooglePlugin {
  /** `code` is missing when the person backed out. */
  signIn(options: { clientId: string; scopes: string[] }): Promise<{ code?: string } | undefined>;
}

export function nativeGoogle(): OrielGooglePlugin | null {
  const capacitor = (window as unknown as { Capacitor?: { Plugins?: { OrielGoogle?: OrielGooglePlugin } } }).Capacitor;
  return capacitor?.Plugins?.OrielGoogle ?? null;
}
