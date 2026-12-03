import { createBrowserRouter } from 'react-router-dom';
import HomePage from '@/pages/HomePage';
import LoginPage from '@/pages/LoginPage';
import RegisterPage from '@/pages/RegisterPage';
import RiderHome from '@/pages/RiderHome';
import DriverHome from '@/pages/DriverHome';
import { RoleGuard } from '@/components/RoleGuard';

export const router = createBrowserRouter([
  { path: '/', element: <HomePage /> },
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  {
    path: '/rider',
    element: (
      <RoleGuard roles={['rider']}>
        <RiderHome />
      </RoleGuard>
    ),
  },
  {
    path: '/driver',
    element: (
      <RoleGuard roles={['driver']}>
        <DriverHome />
      </RoleGuard>
    ),
  },
]);
