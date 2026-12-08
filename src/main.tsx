import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { hasTauriIpc } from './s3Api';
import './styles.css';

if (!hasTauriIpc() && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisterError(error: unknown) {
      console.warn('[QuixPosKassenbuch/pwa] Service worker registration failed:', error);
    },
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
