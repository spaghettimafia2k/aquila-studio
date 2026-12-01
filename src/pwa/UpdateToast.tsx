import { useRegisterSW } from 'virtual:pwa-register/react';
import { useStudio } from '../state/store';
import './UpdateToast.css';

const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * Registers the service worker (registerType: 'prompt') and offers a reload when a
 * new version is waiting. The page is never swapped automatically, so long-open
 * sessions keep their already-loaded (hashed) worklet chunks until the user reloads.
 */
export function UpdateToast() {
  const isRecording = useStudio((s) => s.transport.isRecording);
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      // Long-lived tabs: look for a new deploy periodically.
      setInterval(() => {
        if (navigator.onLine) registration.update().catch(() => {});
      }, UPDATE_CHECK_MS);
    },
  });

  if (!needRefresh) return null;

  return (
    <div className="update-toast" role="status" aria-live="polite">
      <span>New version ready</span>
      <button
        type="button"
        className="update-toast__reload"
        disabled={isRecording}
        title={isRecording ? 'Stop recording before reloading' : 'Reload to update'}
        onClick={() => void updateServiceWorker(true)}
      >
        Reload
      </button>
      <button
        type="button"
        className="update-toast__dismiss"
        aria-label="Dismiss"
        onClick={() => setNeedRefresh(false)}
      >
        ×
      </button>
    </div>
  );
}
