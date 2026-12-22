declare global {
  interface Window {
    adsbygoogle?: unknown[] & { pauseAdRequests?: number };
    googlefc?: { callbackQueue?: Array<Record<string, () => void>> };
  }
}

let consent: Promise<void> | null = null;

/**
 * Loads the AdSense tag, which also shows Google's consent message, with ad
 * requests paused. Resolves once consent is known. It stays pending, so no ad is
 * requested, if the tag is blocked or the consent message never reports back.
 */
export function loadAdSense(clientId: string): Promise<void> {
  consent ??= new Promise((resolve) => {
    const ads = (window.adsbygoogle ??= []);
    ads.pauseAdRequests = 1;
    const googlefc = (window.googlefc ??= {});
    (googlefc.callbackQueue ??= []).push({
      CONSENT_DATA_READY: () => {
        // The loaded tag replaces window.adsbygoogle, so look it up again.
        (window.adsbygoogle ??= []).pauseAdRequests = 0;
        resolve();
      },
    });

    const script = document.createElement("script");
    script.async = true;
    script.crossOrigin = "anonymous";
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${clientId}`;
    document.head.appendChild(script);
  });
  return consent;
}
