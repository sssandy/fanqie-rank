// Lightweight Google Analytics 4 (GA4) helper.
// Activates automatically once a real Measurement ID (G-XXXXXXXXXX) is configured.

const MEASUREMENT_ID = (import.meta.env.VITE_GA_MEASUREMENT_ID || 'G-5J5984H8XN').trim();
let initialized = false;

export function initAnalytics() {
  if (initialized || !MEASUREMENT_ID || !MEASUREMENT_ID.startsWith('G-')) return;
  initialized = true;

  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    window.dataLayer.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', MEASUREMENT_ID, {
    send_page_view: true,
    anonymize_ip: true,
  });

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(MEASUREMENT_ID)}`;
  document.head.appendChild(script);
}

export function trackEvent(eventName, params = {}) {
  if (!initialized || typeof window.gtag !== 'function') return;
  window.gtag('event', eventName, params);
}
