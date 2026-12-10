import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
// Bundled Tamil web font so Tamil food names render (no tofu boxes) on every device.
import '@fontsource/noto-sans-tamil/400.css';
import '@fontsource/noto-sans-tamil/500.css';
import '@fontsource/noto-sans-tamil/600.css';
import '@fontsource/noto-sans-tamil/700.css';
import WellnessValleyApp from './App';
import { SplashScreen } from '@capacitor/splash-screen';
import { Capacitor } from '@capacitor/core';
import { debugLog } from './shared/utils/logger.js';
import { installNativeInputModeSync } from './shared/utils/nativeInputMode.js';
import { installSelectAllOnTextFocus, installDisableNonEditableSelection } from './shared/utils/textSelectionFix.js';
import { applyCachedPremiumTheme } from './features/payments/services/premiumStatus.js';

// Paint Premium blue before the first screen, from the membership already on this phone.
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem('userSignedOut') !== 'true') {
    const savedUserId = localStorage.getItem('dbUserId');
    if (savedUserId) applyCachedPremiumTheme(savedUserId);
  }
} catch { /* private mode */ }

// ✅ PERFORMANCE: Suppress all console output in production
// In iOS WKWebView, every console.log bridges to native — very expensive
if (process.env.NODE_ENV === 'production') {
  const noop = () => {};
  console.log = noop;
  console.warn = noop;
  console.info = noop;
  console.debug = noop;
  // Keep console.error for critical crash reporting only
}

// ✅ CRITICAL FIX: Explicitly hide splash screen to prevent text selection overlay issue //
if (Capacitor.isNativePlatform()) {
  SplashScreen.hide().catch(() => {});
}

// Sync type="tel" + inputmode onto DOM before mobile IME opens.
installNativeInputModeSync();
// Text / search / numeric fields: tap → select full value (type over easily).
installSelectAllOnTextFocus();
// Android: hide Copy / Select all on dashboard text; keep paste in inputs.
installDisableNonEditableSelection();

const root = ReactDOM.createRoot(document.getElementById('root'));

// ✅ ANDROID PERFORMANCE: Disable StrictMode in production for faster rendering
if (process.env.NODE_ENV === 'production') {
  root.render(<WellnessValleyApp />);
} else {
  root.render(
    <React.StrictMode>
      <WellnessValleyApp />
    </React.StrictMode>
  );
}

// Native WebView keeps one origin across APK updates. A service worker from
// an older install serves cached JS and leaves a white page after the splash.
// The website still registers the worker below.
if (Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  const clearNativeServiceWorkers = async () => {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
    if (window.caches) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
    if (
      navigator.serviceWorker.controller &&
      sessionStorage.getItem('wvNativeSwCleared') !== '1'
    ) {
      sessionStorage.setItem('wvNativeSwCleared', '1');
      window.location.reload();
    }
  };
  clearNativeServiceWorkers().catch((error) => {
    console.error('Native service worker cleanup failed:', error);
  });
} else if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
  window.addEventListener('load', () => {
    debugLog('🔧 [PWA] Environment:', {
      isNative: Capacitor.isNativePlatform(),
      platform: Capacitor.getPlatform(),
      nodeEnv: process.env.NODE_ENV
    });
    
    navigator.serviceWorker
      .register('/service-worker.js')
      .then((registration) => {
        debugLog('✅ [PWA] Service Worker registered successfully');
        debugLog('   Scope:', registration.scope);
        debugLog('   Platform:', Capacitor.isNativePlatform() ? 'Android APK' : 'Web');
        
        // Listen for update notifications from service worker
        navigator.serviceWorker.addEventListener('message', (event) => {
          if (event.data.type === 'SW_UPDATED') {
            debugLog('🔄 [PWA] New version detected:', event.data.version);

            // On native Capacitor (Android/iOS), assets are bundled in the APK — no reload needed.
            // Auto-reloading would interrupt active user flows (e.g. profile photo upload).
            if (Capacitor.isNativePlatform()) {
              debugLog('ℹ️ [PWA] Native platform — skipping auto-reload');
              return;
            }

            debugLog('✅ [PWA] Auto-reloading to apply updates...');
            // Silently reload to apply new version (no popup)
            setTimeout(() => {
              window.location.reload();
            }, 1000); // Small delay to ensure service worker is ready
          }
        });
        
        // Detect when new service worker is waiting
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing;
          debugLog('🔄 [PWA] Update found, installing new version...');
          
          newWorker.addEventListener('statechange', () => {
            debugLog('📝 [PWA] Service Worker state:', newWorker.state);
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              debugLog('✅ [PWA] New version installed and ready!');
            }
          });
        });
        
        // Check for updates periodically (every 5 minutes)
        setInterval(() => {
          debugLog('🔍 [PWA] Checking for updates...');
          registration.update();
        }, 5 * 60 * 1000); // Check every 5 minutes
      })
      .catch((error) => {
        console.error('❌ [PWA] Service Worker registration failed:');
        console.error('   Error:', error.message);
        console.error('   This is normal in development mode');
      });
  });
} else {
  if (!('serviceWorker' in navigator)) {
    console.warn('⚠️ [PWA] Service Workers not supported in this browser');
  } else {
    debugLog('ℹ️ [PWA] Service Worker disabled (development mode)');
  }
}
