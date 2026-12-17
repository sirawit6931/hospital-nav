export type InAppBrowserKind = "line" | "facebook" | "messenger";

export const IN_APP_BROWSER_DISMISSED_KEY = "hospital-nav:inapp-hint-dismissed:v1";

/**
 * Detects common Thai mobile In-App WebViews (LINE, Facebook, Messenger)
 * where Geolocation, DeviceOrientation compass, or Web Speech API can be restricted.
 */
export function detectInAppBrowser(userAgent: string): InAppBrowserKind | null {
  if (!userAgent || typeof userAgent !== "string") return null;
  if (/Line\//i.test(userAgent)) {
    return "line";
  }
  if (/Messenger|FBAN\/Messenger/i.test(userAgent)) {
    return "messenger";
  }
  if (/FBAN|FBAV/i.test(userAgent)) {
    return "facebook";
  }
  return null;
}

export function getInAppBrowserLabel(kind: InAppBrowserKind): string {
  switch (kind) {
    case "line":
      return "LINE";
    case "messenger":
      return "Messenger";
    case "facebook":
      return "Facebook";
  }
}

/**
 * Copies a URL to the clipboard with a safe fallback for restrictive mobile WebViews.
 */
export async function copyUrlToClipboard(url: string): Promise<boolean> {
  if (typeof window === "undefined" || !url) return false;

  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      // Fall back to execCommand below
    }
  }

  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = url;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
