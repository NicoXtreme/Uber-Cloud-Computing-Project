import { createBrowserRouter } from 'react-router-dom';
import HomePage from '@/pages/HomePage';
import LoginPage from '@/pages/LoginPage';
import RegisterPage from '@/pages/RegisterPage';
import RiderDashboard from '@/pages/RiderDashboard';
import DriverDashboard from '@/pages/DriverDashboard';
import TripDetailsPage from '@/pages/TripDetailsPage';
import { RoleGuard } from '@/components/RoleGuard';
import { AuthenticatedLayout } from '@/components/AuthenticatedLayout';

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
]);
