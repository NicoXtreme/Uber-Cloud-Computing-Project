import { useId, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AuthLayout } from '@/components/AuthLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/api/client';
import { registerRider } from '@/api/auth';
import { useSession } from '@/session/useSession';

type FieldErrors = Partial<Record<'email' | 'password' | 'displayName', string>>;

type ApiErrorDetail = { path?: string; message?: string };

function extractFieldErrors(error: ApiError): FieldErrors {
  const body = error.body as { error?: { details?: ApiErrorDetail[] } } | null;
  const details = body?.error?.details;
  if (!Array.isArray(details)) return {};
  const out: FieldErrors = {};
  for (const detail of details) {
    if (!detail?.path) continue;
    if (detail.path.includes('email')) out.email = detail.message ?? 'Correo inválido';
    else if (detail.path.includes('password')) out.password = detail.message ?? 'Contraseña inválida';
    else if (detail.path.includes('displayName'))
      out.displayName = detail.message ?? 'Nombre inválido';
  }
  return out;
}

export default function RegisterPage() {
  const emailId = useId();
  const nameId = useId();
  const passwordId = useId();
  const navigate = useNavigate();
  const { session } = useSession();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  if (session) {
    return <Navigate to={session.role === 'driver' ? '/driver' : '/rider'} replace />;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setErrors({});
    setSubmitting(true);
    try {
      const trimmedEmail = email.trim();
      await registerRider({
        email: trimmedEmail,
        password,
        displayName: displayName.trim(),
        role: 'rider',
      });
      toast.success('Cuenta creada. Inicia sesión para continuar.');
      navigate(`/login?role=rider&email=${encodeURIComponent(trimmedEmail)}`);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 409) {
          toast.error('Ese correo ya está registrado');
        } else if (error.status === 422) {
          const fieldErrors = extractFieldErrors(error);
          setErrors(fieldErrors);
          toast.error('Revisa los campos marcados');
        } else {
          toast.error('No pudimos crear la cuenta');
        }
      } else {
        toast.error('No pudimos crear la cuenta');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Crea tu cuenta"
      description="Solo pasajeros. Los conductores se dan de alta desde el backoffice."
      footer={
        <span>
          ¿Ya tienes cuenta? <Link className="text-primary underline" to="/login?role=rider">Inicia sesión</Link>
        </span>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={nameId}>Nombre</Label>
          <Input
            id={nameId}
            name="displayName"
            type="text"
            autoComplete="name"
            required
            value={displayName}
            aria-invalid={errors.displayName ? true : undefined}
            onChange={(e) => setDisplayName(e.currentTarget.value)}
          />
          {errors.displayName && <p className="text-xs text-destructive">{errors.displayName}</p>}
        </div>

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
            aria-invalid={errors.email ? true : undefined}
            enterKeyHint="next"
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
          {errors.email && <p className="text-xs text-destructive">{errors.email}</p>}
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
            autoComplete="new-password"
            minLength={12}
            required
            value={password}
            aria-invalid={errors.password ? true : undefined}
            enterKeyHint="done"
            onChange={(e) => setPassword(e.currentTarget.value)}
          />
          <p className="text-xs text-muted-foreground">Al menos 12 caracteres.</p>
          {errors.password && <p className="text-xs text-destructive">{errors.password}</p>}
        </div>

        <Button type="submit" disabled={submitting}>
          {submitting ? 'Creando…' : 'Crear cuenta'}
        </Button>
      </form>
    </AuthLayout>
  );
}
