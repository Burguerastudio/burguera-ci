#!/usr/bin/env bash
# Hook pre-push de Burguera Studio: tipos, lint y secretos antes de subir. La CI repite esto y mucho más.
# Instalar en un repo:  cp pre-push-hook.sh .git/hooks/pre-push && chmod +x .git/hooks/pre-push
# git pasa por la entrada estándar una línea por rama: <ref local> <sha local> <ref remota> <sha remoto>
set -euo pipefail

paso() { printf '\n[pre-push] %s\n' "$1"; }
fallo() { printf '\n[pre-push] BLOQUEADO: %s\n' "$1" >&2; exit 1; }
es_cero() { [[ "$1" =~ ^0+$ ]]; }

cd "$(git rev-parse --show-toplevel)"
subidas="$(cat)"
rangos=()
while read -r _ local_sha _ remoto_sha; do
  # Sin sha local es que se borra una rama: no se sube nada.
  if [ -z "${local_sha:-}" ] || es_cero "$local_sha"; then continue; fi
  if ! es_cero "$remoto_sha" && git cat-file -e "$remoto_sha^{commit}" 2>/dev/null; then
    rangos+=("$remoto_sha..$local_sha")
  else
    rangos+=("$local_sha --not --remotes")
  fi
done <<< "$subidas"
if [ "${#rangos[@]}" -eq 0 ]; then exit 0; fi

# Secretos primero: es lo más rápido y lo más grave.
patrones='AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60}|sk_live_[A-Za-z0-9]{20}|rk_live_[A-Za-z0-9]{20}|sk-(ant|proj)-[A-Za-z0-9_-]{20}|sbp_[a-f0-9]{40}|sb_secret_[A-Za-z0-9_-]{20}|xox[abprs]-[A-Za-z0-9-]{20}|AIza[A-Za-z0-9_-]{35}|re_[A-Za-z0-9]{8}_[A-Za-z0-9]{20}|-----BEGIN [A-Z ]*PRIVATE KEY-----|postgres(ql)?://[^:/ ]+:[^@/ $<{]{8,}@'
if command -v gitleaks >/dev/null; then
  paso "Secretos (gitleaks)"
  for rango in "${rangos[@]}"; do
    gitleaks git . --log-opts="$rango" --redact --no-banner || fallo "gitleaks ha encontrado un posible secreto. Quítalo del commit y, si es real, rótalo."
  done
else
  paso "Secretos (búsqueda básica; instala gitleaks para una completa)"
  for rango in "${rangos[@]}"; do
    read -r -a args <<< "$rango"
    # Solo se muestran los archivos, nunca el valor.
    hallados="$(git log -p --no-color --no-ext-diff --format= "${args[@]}" | awk '/^\+\+\+ / { f = substr($0, 7); next } /^\+/ { print f ":" $0 }' | { grep -E -e "$patrones" || true; } | cut -d: -f1 | sort -u)"
    if [ -n "$hallados" ]; then fallo "posible secreto en: $(tr '\n' ' ' <<< "$hallados")"; fi
    entornos="$(git log --name-only --diff-filter=AM --format= "${args[@]}" | { grep -E '(^|/)\.env(\.[^/]+)?$' || true; } | { grep -vE '\.(example|sample|template)$' || true; } | sort -u)"
    if [ -n "$entornos" ]; then fallo "se sube un archivo de entorno: $(tr '\n' ' ' <<< "$entornos")"; fi
  done
fi

if [ ! -f package.json ]; then paso "Sin package.json: no hay tipos ni lint que revisar."; exit 0; fi
command -v node >/dev/null || fallo "hace falta Node para revisar tipos y lint."

gestor=npm
if [ -f pnpm-lock.yaml ]; then gestor=pnpm; elif [ -f yarn.lock ]; then gestor=yarn; elif [ -f bun.lock ] || [ -f bun.lockb ]; then gestor=bun; fi
tiene_script() { node -e 'process.exit(JSON.parse(require("fs").readFileSync("package.json", "utf8")).scripts?.[process.argv[1]] ? 0 : 1)' "$1"; }

if tiene_script typecheck; then
  paso "Tipos ($gestor run typecheck)"
  "$gestor" run typecheck || fallo "hay errores de tipos."
elif [ -f tsconfig.json ]; then
  [ -x node_modules/.bin/tsc ] || fallo "hay tsconfig.json pero no TypeScript instalado. Instala las dependencias."
  paso "Tipos (tsc --noEmit)"
  node_modules/.bin/tsc --noEmit || fallo "hay errores de tipos."
fi

if tiene_script lint; then
  paso "Lint ($gestor run lint)"
  "$gestor" run lint || fallo "el lint no pasa."
fi

paso "Correcto. Recuerda: siempre a una rama con PR, nunca directo a main."
