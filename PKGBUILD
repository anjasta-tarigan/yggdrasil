# Maintainer: SLT Developer <slt@example.com>
pkgname=yggdrasil
pkgver=0.8.21
pkgrel=1
pkgdesc="Yggdrasil — local AI harness desktop app"
arch=('x86_64' 'aarch64')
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
)
source_x86_64=("https://github.com/anjasta-tarigan/yggdrasil/releases/download/v${pkgver}/${pkgname}-${pkgver}-x64.tar.xz")
source_aarch64=("https://github.com/anjasta-tarigan/yggdrasil/releases/download/v${pkgver}/${pkgname}-${pkgver}-aarch64.tar.xz")
sha256sums_x86_64=('SKIP')
sha256sums_aarch64=('SKIP')
noextract=()

package() {
  # Extract the tarball
  tar -xJf "${srcdir}/${pkgname}-${pkgver}-${CARCH}.tar.xz" -C "${srcdir}"

  # Find the extracted directory (electron-builder creates productName-version-arch/)
  local app_dir="${srcdir}/${pkgname}-${pkgver}-${CARCH}"

  # Install application files to /opt/yggdrasil
  install -d "${pkgdir}/opt/${pkgname}"
  cp -r "${app_dir}/"* "${pkgdir}/opt/${pkgname}/"

  # Create executable symlink
  install -d "${pkgdir}/usr/bin"
  ln -s "/opt/${pkgname}/yggdrasil" "${pkgdir}/usr/bin/yggdrasil"

  # Install .desktop file
  install -D -m644 /dev/stdin "${pkgdir}/usr/share/applications/${pkgname}.desktop" <<'EOF'
[Desktop Entry]
Name=Yggdrasil
Comment=Local AI harness desktop app
Exec=/opt/yggdrasil/yggdrasil
Icon=/opt/yggdrasil/electron/assets/icon.png
Type=Application
Categories=Network;
Terminal=false
EOF
}

# vim:set ts=2 sw=2 et:
