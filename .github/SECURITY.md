# Security

Alcance mínimo de la postura de seguridad del prototipo (Delivery 4). Aplica a los workflows de CI y al monorepo `prototype/`.

## Auditoría de dependencias

El workflow `.github/workflows/security.yml` ejecuta dos controles en cada PR a `main` y en cada push a `main`:

1. `npm audit --audit-level=high` sobre `prototype/` — falla el job ante vulnerabilidades `high` o `critical`.
2. `actions/dependency-review-action@v4` en PRs — reporta dependencias añadidas o actualizadas con severidad `high`+ y falla el job si las detecta.

### Tratamiento de hallazgos

- El reporte de `npm audit` queda visible en los logs del job y en la vista de checks del PR.
- Ante un hallazgo `high`/`critical`:
  1. Intentar `npm audit fix` desde `prototype/` y validar lint/build/test antes de commitear el lockfile.
  2. Si no hay fix seguro disponible, abrir un issue con la etiqueta `security` que describa el advisory, el impacto en el prototipo y la mitigación acordada.
- Hallazgos `moderate` y `low` no bloquean CI pero conviene revisarlos en la salida de `npm audit` localmente antes de abrir PRs.

## Permisos de workflows

Todos los workflows de este repositorio declaran `permissions: contents: read` a nivel de workflow. Esto reduce el token `GITHUB_TOKEN` al mínimo necesario para checkout y para que `dependency-review-action` lea metadata del PR. Ningún workflow actual requiere escritura sobre el repositorio.

## Manejo de secretos

- No hay secretos configurados ni requeridos por los workflows actuales (`ci.yml`, `security.yml`).
- Los microservicios usan `.env` local para puertos y endpoints no sensibles; `prototype/.env.example` documenta las variables.
- Cuando se habilite la entrega manual a AWS (issue #54), las credenciales se gestionarán vía GitHub OIDC o secrets de repositorio con alcance mínimo. Ese workflow quedará deshabilitado por defecto.
