import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { ApiError } from './lib/api.js';
import './lib/i18n.js';
import './styles/app.css';
import { ElevationProvider } from './components/Elevation.jsx';
import { router } from './router.jsx';
import { ThemeProvider } from './theme/theme.jsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // An expired session must not be retried into a loop; everything else may retry once.
      retry: (count, error) => !(error instanceof ApiError && error.isUnauthenticated) && count < 1,
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ElevationProvider>
          <RouterProvider router={router} />
        </ElevationProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
