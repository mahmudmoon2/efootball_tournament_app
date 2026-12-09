import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AuthProvider } from './lib/auth.jsx';
import { UIProvider } from './components/ui.jsx';
import { PrefsProvider } from './lib/prefs.jsx';
import { ProfilesProvider } from './lib/profiles.jsx';
import './styles.css';
import './arena.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <PrefsProvider>
      <AuthProvider>
        <ProfilesProvider>
        <UIProvider>
          <App />
        </UIProvider>
        </ProfilesProvider>
      </AuthProvider>
      </PrefsProvider>
    </BrowserRouter>
  </React.StrictMode>
);

// Service worker for install-to-home-screen (production only, so dev reloads stay fresh)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
