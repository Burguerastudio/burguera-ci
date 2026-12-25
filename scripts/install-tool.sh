#!/usr/bin/env bash
# Descarga un binario oficial con versión y SHA-256 fijados.
# Uso: install-tool.sh gitleaks|lychee|phpcs|ripgrep <carpeta de destino>
set -euo pipefail

nombre="${1:-}"
destino="${2:?Falta la carpeta de destino}"
binario="$nombre" # nombre del ejecutable dentro del paquete
case "$nombre" in
  gitleaks)
    url="https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz"
    suma="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb" ;;
  lychee)
    url="https://github.com/lycheeverse/lychee/releases/download/lychee-v0.24.2/lychee-x86_64-unknown-linux-gnu.tar.gz"
    suma="1f4e0ef7f6554a6ed33dd7ac144fb2e1bbed98598e7af973042fc5cd43951c9a" ;;
  phpcs)
    url="https://github.com/PHPCSStandards/PHP_CodeSniffer/releases/download/4.0.4/phpcs.phar"
    suma="4b010cd21d8bc8a17e2504792e3c77ef8259126f24caf7eafe7eddef1fa871e9" ;;
  ripgrep)
    sistema="$(uname -s) $(uname -m)"
    if [ "$sistema" != "Linux x86_64" ]; then
      echo "ripgrep solo tiene versión fijada para Linux x86_64 y este runner es $sistema." >&2
      exit 2
    fi
    binario=rg
    url="https://github.com/BurntSushi/ripgrep/releases/download/16.0.0/ripgrep-16.0.0-x86_64-unknown-linux-gnu.tar.gz"
    suma="165451eaf35f977c0bd6cff1fb93e4fcce0ebd87e90a4b5e976507baf50f4a03" ;;
  *) echo "Herramienta desconocida: $nombre" >&2; exit 2 ;;
esac

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 -o "$tmp/paquete" "$url"
echo "$suma  $tmp/paquete" | sha256sum --check --quiet
mkdir "$tmp/contenido"
case "$url" in
  *.phar) cp "$tmp/paquete" "$tmp/contenido/$binario" ;;
  *) tar -xzf "$tmp/paquete" -C "$tmp/contenido" ;;
esac
mkdir -p "$destino"
install -m 755 "$(find "$tmp/contenido" -type f -name "$binario" | head -n 1)" "$destino/$binario"
echo "$nombre instalado y verificado."
