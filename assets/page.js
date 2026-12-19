export function localPage(url) {
  return url.origin === location.origin &&
    (url.pathname === "/" || url.pathname === "/resume/" ||
      /^\/projects\/[1-9]\d*\/$/.test(url.pathname) || url.pathname.startsWith("/workspace/"));
}

export async function readPage(response) {
  if (!response.headers.get("content-type")?.startsWith("text/html")) {
    throw new Error("Site response is not HTML");
  }
  const document = new DOMParser().parseFromString(await response.text(), "text/html");
  const content = document.querySelector("main[data-site-page]");
  const links = document.querySelector(".header-links");
  if (!content || !links) throw new Error("Site layout is unavailable");
  // Only load the known, versioned modules declared by the destination page.
  await Promise.all(Array.from(document.head.querySelectorAll('script[type="module"][src]'), script => {
    const src = script.getAttribute("src");
    if (!/^\/static\/(?:about|resume-viewer|home-image-editor)\.js\?v=[a-f0-9]{8}$/.test(src)) {
      throw new Error("Unexpected page module");
    }
    return import(src);
  }));
  return { document, content, links };
}

export function loadShortcutIcons(container) {
  if (document.body.hasAttribute("data-local-site")) return;
  for (const image of container.querySelectorAll("img[data-shortcut-icon]:not([src])")) {
    image.addEventListener("load", () => image.parentElement?.setAttribute("data-icon-ready", ""), { once: true });
    image.src = image.dataset.shortcutIcon;
  }
}

export function focusWithoutScrolling(target) {
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}
