import { SessionHeader } from '@/components/SessionHeader';

export default function RiderHome() {
  return (
    <div className="flex min-h-dvh flex-col">
      <SessionHeader />
      <main className="flex-1 p-6">
        <h1 className="text-2xl font-semibold">Rider dashboard</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Aquí vendrá el flujo de solicitud de viaje (spec 02).
        </p>
      </main>
    </div>
  );
}
