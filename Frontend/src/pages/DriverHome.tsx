import { SessionHeader } from '@/components/SessionHeader';

export default function DriverHome() {
  return (
    <div className="flex min-h-dvh flex-col">
      <SessionHeader />
      <main className="flex-1 p-6">
        <h1 className="text-2xl font-semibold">Driver dashboard</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Aquí vendrá el inbox de dispatch y la aceptación de viajes (spec 03).
        </p>
      </main>
    </div>
  );
}
