import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { EmbeddedUploadPage } from './components/EmbeddedUploadPage.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { I18nProvider } from './i18n/I18nContext.tsx';
import './index.css';

const isEmbeddedUploadBrowser =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('embed') === 'chapter-upload';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <I18nProvider>
      {isEmbeddedUploadBrowser ? <EmbeddedUploadPage /> : <App />}
    </I18nProvider>
  </ErrorBoundary>
);
