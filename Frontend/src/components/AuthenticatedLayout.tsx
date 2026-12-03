import { Outlet } from 'react-router-dom';
import { EventDrawer } from '@/components/EventDrawer';
import { BackendHealthBanner } from '@/components/BackendHealthBanner';

export function AuthenticatedLayout() {
  return (
    <>
      <BackendHealthBanner />
      <Outlet />
      <EventDrawer />
    </>
  );
}
