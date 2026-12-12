import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@coinbase/cds-web/globalStyles';
import '@coinbase/cds-web/defaultFontStyles';
import '@coinbase/cds-icons/fonts/web/icon-font.css';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import { PortalProvider } from '@coinbase/cds-web/overlays/PortalProvider';
import { MediaQueryProvider } from '@coinbase/cds-web/system/MediaQueryProvider';
import { ThemeProvider } from '@coinbase/cds-web/system/ThemeProvider';
import { theme } from './theme';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MediaQueryProvider>
      <ThemeProvider theme={theme} activeColorScheme="light">
        <PortalProvider>
          <App />
        </PortalProvider>
      </ThemeProvider>
    </MediaQueryProvider>
  </StrictMode>,
);
