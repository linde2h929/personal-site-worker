class HomeImageEditor extends HTMLElement {
  connectedCallback() {
    if (this.initialized) return;
    this.initialized = true;
    this.form = this.querySelector("form");
    this.file = this.form.querySelector('input[type="file"]');
    this.current = this.querySelector("[data-current-image]");
    this.draft = this.querySelector("[data-image-draft]");
    this.canvas = this.querySelector("canvas");
    this.context = this.canvas.getContext("2d", { alpha: false });
    this.zoom = this.form.querySelector('input[type="range"]');
    this.cancel = this.querySelector("[data-cancel-image]");
    this.save = this.form.querySelector('button[type="submit"]');
    this.feedback = this.querySelector("[data-image-status]");
    this.sequence = 0;

    if (!this.context || !this.canvas.toBlob) {
      this.message("当前浏览器无法裁剪图片。", true);
      return;
    }
    this.file.disabled = false;
    this.file.addEventListener("change", () => void this.choose());
    this.cancel.addEventListener("click", () => {
      this.resetDraft();
      this.file.value = "";
      this.message("已取消裁剪。");
      this.file.focus();
    });
    this.zoom.addEventListener("input", () => this.resizeCrop());
    this.canvas.addEventListener("pointerdown", event => this.startDrag(event));
    this.canvas.addEventListener("pointermove", event => this.moveDrag(event));
    this.canvas.addEventListener("lostpointercapture", () => { this.pointer = null; });
    this.canvas.addEventListener("keydown", event => this.moveByKey(event));
    this.form.addEventListener("submit", event => {
      event.preventDefault();
      void this.upload();
    });
  }

  disconnectedCallback() {
    this.resetDraft();
  }

  message(text, error = false) {
    this.feedback.textContent = text;
    this.feedback.classList.toggle("errorlist", error);
    this.feedback.hidden = !text;
    this.feedback.setAttribute("role", error ? "alert" : "status");
  }

  resetDraft() {
    this.sequence++;
    this.photo = null;
    this.pointer = null;
    this.draft.hidden = true;
    this.zoom.value = "1";
    this.context?.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }

  async choose() {
    const file = this.file.files[0];
    if (!file || this.saving) return;
    this.resetDraft();
    this.message("");
    const current = this.sequence;
    try {
      const limit = Number(this.dataset.inputMib);
      if (file.size > limit * 1024 * 1024) throw new Error(`所选图片不能超过 ${limit} MB。`);
      const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      if (current !== this.sequence) return;
      const png = [137, 80, 78, 71, 13, 10, 26, 10].every((part, i) => bytes[i] === part);
      const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      const webp = String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
        String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
      if (!(png || jpeg || webp)) throw new Error("请选择有效的 JPG、PNG 或 WebP 图片。");
      this.objectUrl = URL.createObjectURL(file);
      const photo = new Image();
      photo.alt = "";
      await new Promise((resolve, reject) => {
        photo.onload = resolve;
        photo.onerror = () => reject(new Error("无法读取这张图片，请选择其他图片。"));
        photo.src = this.objectUrl;
      });
      if (current !== this.sequence) return;
      const width = photo.naturalWidth;
      const height = photo.naturalHeight;
      if (!width || !height || Math.max(width, height) > 8192 || width * height > 24_000_000) {
        throw new Error("图片尺寸过大。请选长边不超过 8192 像素、总像素不超过 2400 万的图片。");
      }
      this.photo = photo;
      this.baseScale = Math.max(this.canvas.width / width, this.canvas.height / height);
      this.scale = this.baseScale;
      this.x = (this.canvas.width - width * this.scale) / 2;
      this.y = (this.canvas.height - height * this.scale) / 2;
      this.redraw();
      this.draft.hidden = false;
    } catch (error) {
      if (current !== this.sequence) return;
      this.resetDraft();
      this.file.value = "";
      this.message(error.message, true);
    }
  }

  redraw() {
    if (!this.photo) return;
    const { width, height } = this.canvas;
    const scaledWidth = this.photo.naturalWidth * this.scale;
    const scaledHeight = this.photo.naturalHeight * this.scale;
    this.x = Math.min(0, Math.max(width - scaledWidth, this.x));
    this.y = Math.min(0, Math.max(height - scaledHeight, this.y));
    this.context.fillStyle = "#fff";
    this.context.fillRect(0, 0, width, height);
    this.context.drawImage(this.photo, this.x, this.y, scaledWidth, scaledHeight);
  }

  resizeCrop() {
    if (!this.photo) return;
    const next = this.baseScale * Number(this.zoom.value);
    const factor = next / this.scale;
    const centerX = this.canvas.width / 2;
    const centerY = this.canvas.height / 2;
    this.x = centerX + (this.x - centerX) * factor;
    this.y = centerY + (this.y - centerY) * factor;
    this.scale = next;
    this.redraw();
  }

  startDrag(event) {
    if (!this.photo || this.saving || this.pointer || event.button !== 0) return;
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    this.canvas.setPointerCapture(event.pointerId);
  }

  moveDrag(event) {
    if (!this.pointer || this.pointer.id !== event.pointerId || this.saving) return;
    const rect = this.canvas.getBoundingClientRect();
    this.x += (event.clientX - this.pointer.x) * this.canvas.width / rect.width;
    this.y += (event.clientY - this.pointer.y) * this.canvas.height / rect.height;
    this.pointer.x = event.clientX;
    this.pointer.y = event.clientY;
    this.redraw();
  }

  moveByKey(event) {
    if (!this.photo || this.saving) return;
    const movement = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[event.key];
    if (!Array.isArray(movement)) return;
    event.preventDefault();
    this.x += movement[0];
    this.y += movement[1];
    this.redraw();
  }

  async upload() {
    if (!this.photo || this.saving) return;
    this.saving = true;
    for (const control of [this.file, this.zoom, this.save, this.cancel]) control.disabled = true;
    this.form.setAttribute("aria-busy", "true");
    this.message("正在保存首页图片…");
    try {
      const cropped = await new Promise(resolve => this.canvas.toBlob(resolve, "image/jpeg", .86));
      const limit = Number(this.dataset.outputMib);
      if (cropped?.type !== "image/jpeg" || cropped.size > limit * 1024 * 1024) {
        throw new Error(`无法生成不超过 ${limit} MB 的裁剪图。请换一张图片重试。`);
      }
      const fields = new FormData(this.form);
      fields.set("image", cropped, "home-image.jpg");
      const response = await fetch(this.form.action, {
        method: "POST", body: fields, mode: "same-origin", cache: "no-store", credentials: "same-origin",
      }).catch(() => {
        throw new Error("网络连接中断。请刷新站点设置确认当前图片，或稍后重试。");
      });
      const data = response.headers.get("content-type")?.startsWith("application/json") ? await response.json() : null;
      if (response.status === 422) {
        this.message(data?.error ?? "请重新选择图片。", true);
        this.feedback.tabIndex = -1;
        this.feedback.focus();
        return;
      }
      if (!response.ok || !data?.url) throw new Error(data?.error ?? "未能确认保存结果，请刷新设置页后查看。");
      this.current.src = data.url;
      this.form.elements.version.value = data.version;
      this.file.value = "";
      this.resetDraft();
      this.message("首页图片已保存。");
    } catch (error) {
      this.message(error.message || "未能确认保存结果，请刷新设置页后查看。", true);
    } finally {
      this.saving = false;
      this.form.removeAttribute("aria-busy");
      for (const control of [this.file, this.zoom, this.save, this.cancel]) control.disabled = false;
    }
  }
}

customElements.define("home-image-editor", HomeImageEditor);
