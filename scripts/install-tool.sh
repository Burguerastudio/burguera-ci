#!/usr/bin/env bash
# Descarga un binario oficial con versión y SHA-256 fijados.
# Uso: install-tool.sh gitleaks|lychee <carpeta de destino>
set -euo pipefail

nombre="${1:-}"
destino="${2:?Falta la carpeta de destino}"
case "$nombre" in
  gitleaks)
    url="https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz"
    suma="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb" ;;
  lychee)
    url="https://github.com/lycheeverse/lychee/releases/download/lychee-v0.24.2/lychee-x86_64-unknown-linux-gnu.tar.gz"
    suma="1f4e0ef7f6554a6ed33dd7ac144fb2e1bbed98598e7af973042fc5cd43951c9a" ;;
  *) echo "Herramienta desconocida: $nombre" >&2; exit 2 ;;
esac

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 -o "$tmp/paquete.tar.gz" "$url"
echo "$suma  $tmp/paquete.tar.gz" | sha256sum --check --quiet
mkdir "$tmp/contenido"
tar -xzf "$tmp/paquete.tar.gz" -C "$tmp/contenido"
mkdir -p "$destino"
install -m 755 "$(find "$tmp/contenido" -type f -name "$nombre" | head -n 1)" "$destino/$nombre"
echo "$nombre instalado y verificado."
