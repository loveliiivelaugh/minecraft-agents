import { createBrowserRouter, RouterProvider, Outlet } from 'react-router-dom';
import { Button } from '@mui/material';
import { Providers } from '@components/Providers/Providers';
import { AppShell } from '@components/layout/AppShell';
import HomePage from '@components/pages/HomePage';
import DocsPage from '@components/pages/DocsPage';
import { useUtilityStore } from '@store/index';

function CockpitTopRight() {
  const colorMode = useUtilityStore((state) => state.colorMode);
  const setColorMode = useUtilityStore((state) => state.setColorMode);

  return (
    <Button
      variant="outlined"
      color="inherit"
      onClick={() => setColorMode(colorMode === 'dark' ? 'light' : 'dark')}
      size="small"
      sx={{ minWidth: 0, borderColor: 'divider' }}
    >
      {colorMode === 'dark' ? 'Light' : 'Dark'}
    </Button>
  );
}

function Layout() {
  return (
    <Providers>
      {() => (
        <AppShell title="Minecraft Cockpit" topRight={<CockpitTopRight />}>
          <Outlet />
        </AppShell>
      )}
    </Providers>
  );
}

const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'docs', element: <DocsPage /> },
    ],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
