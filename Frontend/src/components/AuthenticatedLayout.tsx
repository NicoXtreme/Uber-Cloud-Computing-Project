import { Outlet } from 'react-router-dom';
import { EventDrawer } from '@/components/EventDrawer';

export function AuthenticatedLayout() {
  return (
    <>
      <Outlet />
      <EventDrawer />
    </>
  );
}
