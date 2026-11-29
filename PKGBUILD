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
source=("https://github.com/anjasta-tarigan/yggdrasil/releases/download/v${pkgver}/${pkgname}-${pkgver}-${CARCH}.pkg.tar.zst")
sha256sums=('SKIP')

package() {
  # Install prebuilt application files
  cp -r "${srcdir}/opt" "${pkgdir}/opt"
  cp -r "${srcdir}/usr" "${pkgdir}/usr"
}

# vim:set ts=2 sw=2 et:
