/* Small page behaviors; progressive enhancement only. */

(function () {
  "use strict";

  function flashCopied(btn) {
    btn.classList.add("copied");
    btn.textContent = "Copied";
    window.setTimeout(function () {
      btn.classList.remove("copied");
      btn.textContent = "Copy command";
    }, 1600);
  }

  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        legacyCopy(text, done);
      });
      return;
    }
    legacyCopy(text, done);
  }

  function legacyCopy(text, done) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "absolute";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand("copy");
    } catch {
      /* clipboard unavailable; nothing else to try */
    }
    document.body.removeChild(area);
    done();
  }

  document.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest(".copy-btn") : null;
    if (!btn) return;
    var box = btn.closest(".install-box");
    var code = box && box.querySelector("code");
    if (!code) return;
    copyText(code.textContent.trim(), function () {
      flashCopied(btn);
    });
  });

  /* The Ko-fi widget draws its button wherever it likes; keep it inside the
     fixed dock if it landed elsewhere (e.g. below the footer). */
  function dockKofi() {
    var dock = document.getElementById("kofi-support");
    if (!dock) return;
    var btn = dock.querySelector(".btn-container");
    if (btn) {
      // Widget loaded successfully: keep its button and hide any fallback.
      var fallback = dock.querySelector(".kofi-fallback-btn");
      if (fallback) fallback.remove();
      return;
    }
    // Widget blocked/blocked: provide a static link that ad blockers can't hide.
    if (!dock.querySelector(".kofi-fallback-btn")) {
      var a = document.createElement("a");
      a.href = "https://ko-fi.com/Z8Z01RRBP4";
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "kofi-fallback-btn";
      a.setAttribute("aria-label", "Support Yggdrasil on Ko-fi");
      a.textContent = "Buy me food";
      dock.appendChild(a);
    }
  }
  dockKofi();
  document.addEventListener("DOMContentLoaded", dockKofi);

  /* ------------------------------------------------------------------ */
  /* Desktop download: auto-detect OS, fetch latest release assets,      */
  /* and present the matching installer. Falls back to manual links.    */
  /* ------------------------------------------------------------------ */

  (function () {
    "use strict";

    var RELEASES_API =
      "https://api.github.com/repos/anjasta-tarigan/yggdrasil/releases/latest";
    var RELEASES_PAGE =
      "https://github.com/anjasta-tarigan/yggdrasil/releases";

    var detecting = document.getElementById("download-detecting");
    var chosen = document.getElementById("download-chosen");
    var fallback = document.getElementById("download-fallback");
    var chosenOs = document.getElementById("chosen-os");
    var downloadBtn = document.getElementById("download-btn");
    var chips = {
      mac: document.getElementById("chip-mac"),
      win: document.getElementById("chip-win"),
      linux: document.getElementById("chip-linux"),
    };
    var manualLinks = {
      mac: document.querySelector(".manual-link.os-mac"),
      win: document.querySelector(".manual-link.os-win"),
      linux: document.querySelector(".manual-link.os-linux"),
    };

    if (!detecting || !chosen || !fallback || !downloadBtn) return;

    function showDetecting() {
      detecting.hidden = false;
      chosen.hidden = true;
      fallback.hidden = true;
    }

    function showChosen(osLabel, url) {
      detecting.hidden = true;
      chosen.hidden = false;
      fallback.hidden = true;
      chosenOs.textContent = osLabel;
      downloadBtn.href = url;
      downloadBtn.hidden = false;
      if (chips.mac) chips.mac.classList.remove("active");
      if (chips.win) chips.win.classList.remove("active");
      if (chips.linux) chips.linux.classList.remove("active");
    }

    function showFallback(macUrl, winUrl, linuxUrl) {
      detecting.hidden = true;
      chosen.hidden = true;
      fallback.hidden = false;
      downloadBtn.hidden = true;
      if (manualLinks.mac) manualLinks.mac.href = macUrl || RELEASES_PAGE;
      if (manualLinks.win) manualLinks.win.href = winUrl || RELEASES_PAGE;
      if (manualLinks.linux) manualLinks.linux.href = linuxUrl || RELEASES_PAGE;
    }

    function detectOS() {
      var ua = navigator.userAgent;
      var plat = navigator.platform || "";
      if (/Mac|iPod|iPhone|iPad/.test(plat)) return "mac";
      if (/Macintosh/.test(ua) || /Mac OS X/.test(ua)) return "mac";
      if (/Win/.test(plat) || /Windows/.test(ua)) return "win";
      if (/Linux/.test(plat) || /Linux/.test(ua)) return "linux";
      return null;
    }

    function arm64() {
      var ua = navigator.userAgent;
      var plat = navigator.platform || "";
      return /arm64|aarch64|Apple Silicon/.test(ua + " " + plat);
    }

    function assetNameFor(os) {
      var arch = arm64() ? "-arm64" : "-x64";
      switch (os) {
        case "mac": return "Yggdrasil-latest" + arch + ".dmg";
        case "win": return "Yggdrasil-latest" + arch + ".exe";
        case "linux": return "Yggdrasil-latest" + arch + ".pkg.tar.zst";
        default: return null;
      }
    }

    function versionTag(data) {
      var tag = data.tag_name || "";
      return tag.replace(/^v/, "");
    }

    function setManualLinks(assets, version) {
      var byName = {};
      assets.forEach(function (a) { byName[a.name] = a.browser_download_url; });
      var arch = arm64() ? "-arm64" : "-x64";
      var macUrl = byName["Yggdrasil-" + version + arch + ".dmg"]
        || byName["Yggdrasil-latest" + arch + ".dmg"];
      var winUrl = byName["Yggdrasil-" + version + arch + ".exe"]
        || byName["Yggdrasil-latest" + arch + ".exe"];
      var linuxUrl = byName["Yggdrasil-" + version + arch + ".pkg.tar.zst"]
        || byName["Yggdrasil-latest" + arch + ".pkg.tar.zst"];
      showFallback(macUrl, winUrl, linuxUrl);
    }

    function chooseAsset(os, assets, version) {
      var byName = {};
      assets.forEach(function (a) { byName[a.name] = a.browser_download_url; });
      var arch = arm64() ? "-arm64" : "-x64";
      var name = "Yggdrasil-" + version + arch;
      if (os === "mac") name += ".dmg";
      else if (os === "win") name += ".exe";
      else if (os === "linux") name += ".pkg.tar.zst";
      var url = byName[name];
      if (!url) {
        // Fall back to any asset matching OS suffix and arch.
        var suffix = os === "mac" ? ".dmg" : os === "win" ? ".exe" : ".pkg.tar.zst";
        var match = assets.find(function (a) {
          return a.name.endsWith(arch + suffix);
        });
        url = match ? match.browser_download_url : null;
      }
      if (!url) {
        // Last resort: any asset matching OS suffix.
        var suffix2 = os === "mac" ? ".dmg" : os === "win" ? ".exe" : ".pkg.tar.zst";
        var match2 = assets.find(function (a) { return a.name.endsWith(suffix2); });
        url = match2 ? match2.browser_download_url : null;
      }
      return url;
    }

    function loadLatestRelease() {
      fetch(RELEASES_API, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "yggdrasil-site" },
      })
        .then(function (res) {
          if (!res.ok) throw new Error("status " + res.status);
          return res.json();
        })
        .then(function (data) {
          var os = detectOS();
          var assets = data.assets || [];
          var version = versionTag(data);
          var url = chooseAsset(os, assets, version);
          if (url) {
            var labels = { mac: "macOS", win: "Windows", linux: "Linux" };
            showChosen(labels[os] || "your system", url);
          } else {
            setManualLinks(assets, version);
          }
        })
        .catch(function () {
          setManualLinks(null, null, null);
        });
    }

    showDetecting();
    loadLatestRelease();

    /* Manual link chips: highlight the matching OS chip on click. */
    document.addEventListener("click", function (e) {
      var link = e.target && e.target.closest ? e.target.closest(".manual-link") : null;
      if (!link) return;
      if (link.classList.contains("os-mac") && chips.mac) chips.mac.classList.add("active");
      if (link.classList.contains("os-win") && chips.win) chips.win.classList.add("active");
      if (link.classList.contains("os-linux") && chips.linux) chips.linux.classList.add("active");
    });
  })();

  /* Floating back-to-top: appears once the reader is past the fold and
     glides back up. */
  var toTop = document.getElementById("to-top");
  var prefersReduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var lastShown = false;
  var ticking = false;

  function checkToTop() {
    var show = window.scrollY > 480;
    if (show !== lastShown) {
      toTop.classList.toggle("is-visible", show);
      lastShown = show;
    }
  }

  if (toTop) {
    checkToTop();
    window.addEventListener(
      "scroll",
      function () {
        if (ticking) return;
        ticking = true;
        window.requestAnimationFrame(function () {
          checkToTop();
          ticking = false;
        });
      },
      { passive: true }
    );
    toTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: prefersReduced ? "auto" : "smooth" });
    });
  }
})();
