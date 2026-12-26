// The custom element owns all scroll, media and WebGL state for one home visit.
class Hangar extends HTMLElement {
  connectedCallback() {
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    const main = this.closest("main");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const viewport = this.querySelector(".viewport");
    const motion = this.querySelector("[data-motion]");
    const full = this.querySelector("[data-full]");
    const progress = this.querySelector(".track div");
    const enter = this.querySelector(".enter");
    const label = enter.querySelector("span");
    const chapters = document.querySelectorAll(".chapters a");
    const sections = [this, main.querySelector("#about"), main.querySelector("#projects")];
    let range,
      loading = false,
      paused = reduced.matches;
    const update = () => {
      const top = this.getBoundingClientRect().top;
      const fraction = Math.min(1, Math.max(0, -top / range));
      const visible = top + this.offsetHeight > 0 && !document.hidden;
      this.toggleAttribute("data-top", top > -48);
      const next =
        this.assembly && (paused || this.hasAttribute("data-still") || fraction >= 0.8)
          ? "关于我"
          : "开始探索";
      if (label.textContent !== next) label.textContent = next;
      progress.style.transform = "scaleX(" + (0.08 + 0.92 * fraction) + ")";
      this.toggleAttribute("data-idle", !visible || paused);
      this.assembly?.update(visible && !paused);
      let current = 0;
      sections.forEach((section, i) => {
        if (section.getBoundingClientRect().top < innerHeight * 0.4) current = i;
      });
      chapters.forEach((link, i) => link.classList.toggle("current", i === current));
      if (
        visible &&
        !loading &&
        !paused &&
        !navigator.connection?.saveData &&
        /^\/static\/assembly\.js\?v=[0-9a-f]{8}$/.test(this.dataset.engine)
      ) {
        loading = true;
        import(this.dataset.engine)
          .then(({ assemble }) => {
            if (signal.aborted || paused) {
              loading = false;
              return;
            }
            this.assembly = assemble(this, viewport);
            if (!this.assembly) this.setAttribute("data-still", "");
            update();
          })
          .catch(() => {
            this.assembly?.destroy();
            this.assembly = null;
            this.setAttribute("data-still", "");
          });
      }
    };
    const measure = () => {
      range = Math.max(1, this.offsetHeight - viewport.offsetHeight);
      this.assembly?.resize();
      update();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(this);
    signal.addEventListener("abort", () => observer.disconnect());
    const setMotion = (value) => {
      paused = value;
      motion.hidden = false;
      motion.setAttribute("aria-label", value ? "启用动态效果" : "暂停动态效果");
      this.toggleAttribute("data-paused", value);
      this.toggleAttribute("data-static", value && (!this.assembly || scrollY === 0));
      measure();
    };
    motion.addEventListener("click", () => setMotion(!paused), { signal });
    reduced.addEventListener("change", () => setMotion(reduced.matches), { signal });
    if (document.fullscreenEnabled) {
      full.hidden = false;
      full.addEventListener(
        "click",
        async () => {
          try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await document.documentElement.requestFullscreen();
          } catch {
            full.hidden = true;
          }
        },
        { signal },
      );
      document.addEventListener(
        "fullscreenchange",
        () => {
          full.setAttribute("aria-label", document.fullscreenElement ? "退出全屏" : "全屏浏览");
        },
        { signal },
      );
    }
    for (const link of [enter, this.querySelector(".scroll-cue")]) {
      link.addEventListener(
        "click",
        (event) => {
          if (
            event.ctrlKey ||
            event.shiftKey ||
            event.metaKey ||
            event.altKey ||
            paused ||
            !this.assembly ||
            this.hasAttribute("data-still")
          )
            return;
          event.preventDefault();
          const y = scrollY + this.getBoundingClientRect().top;
          if (scrollY < y + range * 0.8) scrollTo({ top: y + range, behavior: "smooth" });
          else sections[1].scrollIntoView({ behavior: "smooth" });
        },
        { signal },
      );
    }
    window.addEventListener("scroll", update, { passive: true, signal });
    document.addEventListener("visibilitychange", update, { signal });
    this.setupPanel(main, signal);
    this.setupBeads(main, signal);
    if (navigator.connection?.saveData) this.setAttribute("data-still", "");
    setMotion(paused);
  }

  setupPanel(main, signal) {
    const quick = this.querySelector("[data-quick]");
    if (!quick) return;
    const panel = main.querySelector(".quick-panel");
    const overview = main.querySelector(".home-overview");
    const terminal = overview.parentNode;
    quick.addEventListener(
      "click",
      (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        panel.append(overview);
        panel.showModal();
      },
      { signal },
    );
    panel.addEventListener("close", () => terminal.append(overview), { signal });
    panel.addEventListener(
      "click",
      (event) => {
        if (event.target === panel) panel.close();
      },
      { signal },
    );
  }

  setupBeads(main, signal) {
    const button = main.querySelector(".bead");
    const dots = main.querySelectorAll(".life-dots button");
    const pattern = [
      "00100000100",
      "00100000100",
      "11111011111",
      "00100000100",
      "01110001110",
      "10101010101",
      "00100000100",
      "00100000100",
    ];
    button.replaceChildren();
    for (const row of pattern)
      for (const bit of row) {
        button.append(document.createElement(bit === "1" ? "i" : "span"));
      }
    button.hidden = false;
    if (!dots.length) button.setAttribute("aria-label", "切换拼豆颜色");
    button.addEventListener(
      "click",
      () => {
        button.classList.toggle("lit");
        const index = Array.from(dots).findIndex((dot) => dot.hasAttribute("aria-current"));
        dots[(index + 1) % dots.length]?.click();
        if (dots.length) main.querySelector("life-carousel").scrollIntoView({ block: "nearest" });
      },
      { signal },
    );
  }

  disconnectedCallback() {
    this.controller.abort();
    this.assembly?.destroy();
    this.assembly = null;
  }
}
customElements.define("lin-hangar", Hangar);
