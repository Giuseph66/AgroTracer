import '@fontsource-variable/archivo';
import '@fontsource/archivo-black';
import '@fontsource/spline-sans-mono/400.css';
import './styles.css';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import { App } from './app';
import { ApiError } from './lib/api';
import { ToastHost } from './ui/kit';

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <ToastHost>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ToastHost>
    </QueryClientProvider>
  </StrictMode>,
);
