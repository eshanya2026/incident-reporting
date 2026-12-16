import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App.tsx';
import './index.css';
import { startStackedTables } from './lib/stackedTables';

startStackedTables();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Treat cached data as stale at once, so opening a page (or navigating back to it) always
      // refetches the current server state. Without this, an incident changed by someone else — or by
      // this user on another screen — kept showing its old status/data until a hard reload. React Query
      // still shows the cached copy instantly and updates in place when the fresh response arrives, so
      // this is not a blank-screen refetch.
      // refetchOnWindowFocus stays off on purpose: some edit forms (e.g. the CAPA actions) re-seed from
      // the server copy when their query refetches, so a focus-triggered refetch mid-typing would wipe
      // unsaved text. Refetch-on-mount (from staleTime: 0) already refreshes every page the user opens.
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
      retry: 1,
      staleTime: 0,
    },
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
);
