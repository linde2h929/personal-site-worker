class LifeCarousel extends HTMLElement {
  connectedCallback() {
    const controls = this.querySelector(".life-controls");
    if (!controls || !controls.hidden) return;
    const slides = [...this.querySelectorAll(".life-slide")];
    const dots = [...controls.querySelectorAll("[data-slide]")];
    let index = 0;
    const show = target => {
      index = (target + slides.length) % slides.length;
      slides.forEach((slide, i) => {
        slide.inert = i !== index;
        if (i === index) slide.removeAttribute("aria-hidden");
        else slide.setAttribute("aria-hidden", "true");
      });
      dots.forEach((dot, i) => {
        if (i === index) dot.setAttribute("aria-current", "true");
        else dot.removeAttribute("aria-current");
      });
      controls.querySelector("[data-life-status]").textContent = `第 ${index + 1} 张，共 ${slides.length} 张`;
    };
    controls.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (button) show(button.hasAttribute("data-slide") ? Number(button.dataset.slide) : index + Number(button.dataset.step));
    });
    this.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      show(index + (event.key === "ArrowLeft" ? -1 : 1));
    });
    let start;
    const track = this.querySelector(".life-slides");
    track.addEventListener("touchstart", event => {
      start = event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    track.addEventListener("touchcancel", () => { start = null; }, { passive: true });
    track.addEventListener("touchend", event => {
      if (!start || event.touches.length) { start = null; return; }
      const end = event.changedTouches[0];
      const x = end.clientX - start.clientX;
      const y = end.clientY - start.clientY;
      start = null;
      if (Math.abs(x) > 42 && Math.abs(x) > 1.4 * Math.abs(y)) show(index + (x < 0 ? 1 : -1));
    }, { passive: true });
    controls.hidden = false;
  }
}

function compactLines(text) {
  return text.split(/\r\n?|\n/).filter(line => line.trim()).join("\n");
}

class AboutEditor extends HTMLElement {
  connectedCallback() {
    if (this.form) {
      this.connectedWidth();
      return;
    }
    this.form = this.querySelector("form");
    this.rows = this.querySelector("[data-about-rows]");
    this.preview = this.querySelector(".about-preview");
    this.status = this.querySelector("[data-about-status]");
    this.templates = this.querySelector("[data-card-templates]");
    this.saved = this.read();
    this.refresh();
    this.connectedWidth();
    this.form.addEventListener("input", () => this.refresh());
    this.form.addEventListener("focusout", event => {
      const field = event.target;
      if (!(field instanceof HTMLTextAreaElement)) return;
      // Avoid moving a control between pointer-down and click.
      if (!event.relatedTarget || event.relatedTarget.closest?.("button, summary, a")) return;
      const body = compactLines(field.value);
      if (body === field.value) return;
      field.value = body;
      this.refresh();
    });
    this.form.addEventListener("click", event => this.change(event));
    this.form.addEventListener("submit", event => {
      event.preventDefault();
      void this.save();
    });
  }

  // Wrapping can change when the viewport resizes without an input event.
  connectedWidth() {
    this.widthObserver ??= new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width === this.rowsWidth) return;
      this.rowsWidth = width;
      this.sizeTextareas();
    });
    this.widthObserver.observe(this.rows);
  }

  disconnectedCallback() {
    this.widthObserver?.disconnect();
    this.rowsWidth = undefined;
  }

  sizeTextareas() {
    for (const field of this.form.querySelectorAll("textarea")) {
      field.style.height = "0px";
      const border = field.offsetHeight - field.clientHeight;
      field.style.height = `${field.scrollHeight + border}px`;
    }
  }

  read() {
    const cards = Array.from(this.rows.children, row => ({
      title: row.querySelector("input").value,
      body: row.querySelector("textarea").value,
    }));
    return { intro: this.form.elements.intro.value, cards, revision: this.form.elements.revision.value };
  }

  refresh() {
    this.sizeTextareas();
    this.preview.textContent = compactLines(this.form.elements.intro.value) || "暂无介绍";
    const rows = [...this.rows.children];
    rows.forEach((row, i) => {
      row.querySelector("legend").textContent = `第 ${i + 1} 张生活卡片`;
      row.querySelector('[data-order="-1"]').disabled = i === 0;
      row.querySelector('[data-order="1"]').disabled = i === rows.length - 1;
    });
    for (const button of this.templates.querySelectorAll("button")) {
      button.disabled = rows.length >= Number(this.dataset.cardLimit);
    }
    const dirty = JSON.stringify(this.saved) !== JSON.stringify(this.read());
    this.querySelector('[type="submit"]').disabled = !dirty;
    this.querySelector("[data-reset-about]").disabled = !dirty;
  }

  add({ title, body }) {
    const fragment = this.querySelector("template").content.cloneNode(true);
    const input = fragment.querySelector("input");
    input.value = title;
    fragment.querySelector("textarea").value = body;
    this.rows.append(fragment);
    return input;
  }

  render({ intro, cards, revision }) {
    this.form.elements.intro.value = intro;
    this.form.elements.revision.value = revision;
    this.rows.replaceChildren();
    for (const card of cards) this.add(card);
    this.refresh();
  }

  change(event) {
    const button = event.target.closest("button");
    if (!button || this.saving) return;
    this.status.textContent = "";
    if (button.hasAttribute("data-template")) {
      this.add({ title: button.dataset.template, body: "" }).focus();
      this.templates.open = false;
    } else if (button.hasAttribute("data-remove-card")) {
      const row = button.closest("fieldset");
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      (next?.querySelector("input") ?? this.templates.querySelector("summary")).focus();
    } else if (button.hasAttribute("data-order")) {
      const row = button.closest("fieldset");
      if (button.dataset.order === "-1") row.previousElementSibling?.before(row);
      else row.nextElementSibling?.after(row);
      this.refresh();
      (button.disabled ? row.querySelector("input") : button).focus();
    } else if (button.hasAttribute("data-reset-about")) {
      this.render(this.saved);
      this.status.textContent = "已取消修改。";
      this.form.elements.intro.focus();
    }
    this.refresh();
  }

  async save() {
    if (this.saving) return;
    const draft = this.read();
    let invalid = false;
    this.saving = true;
    this.form.inert = true;
    // Keep the status region available while the form is locked.
    this.append(this.status);
    this.status.textContent = "正在保存…";
    try {
      const response = await fetch(this.form.action, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft), mode: "same-origin", cache: "no-store",
      });
      const saved = response.headers.get("content-type")?.startsWith("application/json") ? await response.json() : null;
      if (!response.ok || !saved?.revision) {
        invalid = response.status === 422;
        this.status.textContent = saved?.error ?? "保存失败，草稿已保留。";
        return;
      }
      this.saved = saved;
      this.render(saved);
      this.status.textContent = "【关于我】已保存";
    } catch {
      this.status.textContent = "无法确认保存结果，草稿已保留。";
    } finally {
      this.saving = false;
      this.form.inert = false;
      if (invalid) {
        this.status.tabIndex = -1;
        this.status.focus();
      } else if (this.isConnected) this.form.elements.intro.focus({ preventScroll: true });
    }
  }
}

customElements.define("life-carousel", LifeCarousel);
customElements.define("about-editor", AboutEditor);
