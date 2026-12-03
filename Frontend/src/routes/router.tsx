import { createBrowserRouter, Link } from 'react-router-dom';
import HomePage from '@/pages/HomePage';
import LoginPage from '@/pages/LoginPage';
import RegisterPage from '@/pages/RegisterPage';
import RiderDashboard from '@/pages/RiderDashboard';
import DriverDashboard from '@/pages/DriverDashboard';
import TripDetailsPage from '@/pages/TripDetailsPage';
import { RoleGuard } from '@/components/RoleGuard';
import { AuthenticatedLayout } from '@/components/AuthenticatedLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

function NotFoundPage() {
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Página no encontrada</CardTitle>
          <CardDescription>La ruta que buscas no existe.</CardDescription>
        </CardHeader>
        <CardContent>
          <Link to="/">
            <Button variant="outline">Ir al inicio</Button>
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}

export const router = createBrowserRouter([
  { path: '/', element: <HomePage /> },
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  {
    element: <AuthenticatedLayout />,
    children: [
      {
        path: '/rider',
        element: (
          <RoleGuard roles={['rider']}>
            <RiderDashboard />
          </RoleGuard>
        ),
      },
      {
        path: '/driver',
        element: (
          <RoleGuard roles={['driver']}>
            <DriverDashboard />
          </RoleGuard>
        ),
      },
      {
        path: '/trips/:tripId',
        element: (
          <RoleGuard roles={['rider', 'driver']}>
            <TripDetailsPage />
          </RoleGuard>
        ),
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);
