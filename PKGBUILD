# Maintainer: SLT Developer <slt@example.com>
pkgname=yggdrasil
pkgver=0.9.10
pkgrel=1
pkgdesc="Yggdrasil — local AI harness desktop app"
arch=('x86_64')
url="https://github.com/anjasta-tarigan/yggdrasil"
license=('MIT')
depends=(
  'gtk3'
  'libnotify'
  'nss'
  'libxss'
  'libxtst'
  'xdg-utils'
  'at-spi2-core'
  'libsecret'
  # Linked directly by the Electron binary; gtk3 does not pull these in.
  'alsa-lib'
  'libcups'
  'mesa'
  'libdrm'
)
# electron-builder artifact names use its own arch spellings (x64/arm64) and a
# capitalised product name. Keep these in sync with electron-builder.json.
_electron_arch=x64
source=(
  "Yggdrasil-${pkgver}-${_electron_arch}.tar.xz::${url}/releases/download/v${pkgver}/Yggdrasil-${pkgver}-${_electron_arch}.tar.xz"
  "yggdrasil.png::${url}/raw/v${pkgver}/electron/assets/icon.png"
)
# shortcut: hashes are skipped because the release is rebuilt per version; fill
# them in with `updpkgsums` when packaging for the AUR.
sha256sums=('SKIP' 'SKIP')
options=(!strip)

package() {
  local appdir="Yggdrasil-${pkgver}-${_electron_arch}"

  install -d "${pkgdir}/opt/${pkgname}"
  cp -a "${srcdir}/${appdir}/." "${pkgdir}/opt/${pkgname}/"

  # Electron's SUID sandbox helper must stay root-owned and setuid.
  chmod 4755 "${pkgdir}/opt/${pkgname}/chrome-sandbox"

  install -d "${pkgdir}/usr/bin"
  ln -s "/opt/${pkgname}/yggdrasil" "${pkgdir}/usr/bin/${pkgname}"

  install -Dm644 "${srcdir}/yggdrasil.png" \
    "${pkgdir}/usr/share/icons/hicolor/1024x1024/apps/${pkgname}.png"

  install -Dm644 /dev/stdin "${pkgdir}/usr/share/applications/${pkgname}.desktop" <<'EOF'
[Desktop Entry]
Name=Yggdrasil
Comment=Local AI harness desktop app
Exec=/opt/yggdrasil/yggdrasil
Icon=yggdrasil
Type=Application
Categories=Network;
Terminal=false
EOF
}

# vim:set ts=2 sw=2 et:
