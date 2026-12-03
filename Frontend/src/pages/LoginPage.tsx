import { useId, useState, type FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AuthLayout } from '@/components/AuthLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/api/client';
import { useSession } from '@/session/useSession';

type RoleHint = 'rider' | 'driver' | null;

function readRoleHint(raw: string | null): RoleHint {
  return raw === 'rider' || raw === 'driver' ? raw : null;
}

function readSafeRedirect(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return null;
  return raw;
}

export default function LoginPage() {
  const emailId = useId();
  const passwordId = useId();
  const otpId = useId();
  const [params] = useSearchParams();
  const { session, login } = useSession();
  const roleHint = readRoleHint(params.get('role'));
  const safeFrom = readSafeRedirect(params.get('from'));

  const [email, setEmail] = useState(() => params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('000000');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (session) {
    const target = safeFrom ?? (session.role === 'driver' ? '/driver' : '/rider');
    return <Navigate to={target} replace />;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const next = await login({ email: email.trim(), password, otp });
      toast.success(`Bienvenido, ${next.displayName}`, { id: 'login-success' });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        toast.error('Credenciales inválidas');
      } else if (error instanceof ApiError && error.status === 422) {
        toast.error('Revisa el correo, contraseña (mín. 8 caracteres) y OTP de 6 dígitos');
      } else {
        toast.error('No pudimos iniciar sesión. Intenta de nuevo.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const heading = roleHint === 'driver' ? 'Bienvenido, conductor' : 'Bienvenido, pasajero';
  const subtitle =
    roleHint === 'driver'
      ? 'Ingresa con tu cuenta de conductor para empezar a recibir solicitudes.'
      : 'Ingresa con tu cuenta para pedir un viaje.';

  return (
    <AuthLayout
      title={heading}
      description={subtitle}
      footer={
        roleHint === 'driver' ? (
          <span>¿Eres conductor nuevo? Habla con tu administrador.</span>
        ) : (
          <span>
            ¿No tienes cuenta? <Link className="text-primary underline" to="/register">Regístrate</Link>
          </span>
        )
      }
    >
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={emailId}>Correo</Label>
          <Input
            id={emailId}
            name="email"
            type="email"
            autoComplete="username"
            spellCheck={false}
            required
            value={email}
            enterKeyHint="next"
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor={passwordId}>Contraseña</Label>
            <button
              type="button"
              className="text-xs text-muted-foreground underline"
              onClick={() => setShowPassword((v) => !v)}
              aria-pressed={showPassword}
            >
              {showPassword ? 'Ocultar' : 'Mostrar'}
            </button>
          </div>
          <Input
            id={passwordId}
            name="password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            required
            value={password}
            enterKeyHint="next"
            onChange={(e) => setPassword(e.currentTarget.value)}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={otpId}>Código OTP (demo)</Label>
          <Input
            id={otpId}
            name="otp"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            value={otp}
            enterKeyHint="done"
            onChange={(e) => setOtp(e.currentTarget.value.replace(/\D/g, '').slice(0, 6))}
          />
          <p className="text-xs text-muted-foreground">
            El demo acepta <code>000000</code>.
          </p>
        </div>

        <Button type="submit" disabled={submitting}>
          {submitting ? 'Ingresando…' : 'Iniciar sesión'}
        </Button>
      </form>
    </AuthLayout>
  );
}
