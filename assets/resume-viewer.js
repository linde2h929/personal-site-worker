document.addEventListener("change", event => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.matches("[data-resume-upload] input[type=file]")) return;
  const file = input.files[0];
  if (!file) return;
  const status = input.form.querySelector(".resume-upload-status");
  if (file.size > 8 * 1024 * 1024) {
    status.textContent = "请选择不超过 8 MB 的 PDF。";
    input.value = "";
    return;
  }
  status.textContent = "正在上传 PDF…";
  input.form.requestSubmit();
});

class ResumePreview extends HTMLElement {
  connectedCallback() {
    const pages = this.querySelector("[data-preview-pages]");
    const status = this.querySelector("[data-preview-status]");
    if (!pages || !status) return;
    status.hidden = false;
    const session = { pages, status, visible: new Set(), records: [] };
    this.session = session;
    void this.load(session);
  }

  disconnectedCallback() {
    const session = this.session;
    if (!session) return;
    this.session = null;
    session.intersection?.disconnect();
    session.resize?.disconnect();
    for (const record of session.records) this.release(record);
    void session.loading?.destroy().catch(() => {});
  }

  async load(session) {
    try {
      const engine = await import(enginePath + "pdf.mjs");
      if (this.session !== session) return;
      engine.GlobalWorkerOptions.workerSrc = enginePath + "pdf.worker.mjs";
      session.loading = engine.getDocument({
        url: this.dataset.url,
        cMapUrl: enginePath + "cmaps/",
        cMapPacked: true,
        standardFontDataUrl: enginePath + "standard_fonts/",
        iccUrl: enginePath + "iccs/",
        wasmUrl: enginePath + "wasm/",
        disableRange: true,
        isEvalSupported: false,
      });
      session.pdf = await session.loading.promise;
      const first = await session.pdf.getPage(1);
      if (this.session !== session) return;
      const size = first.getViewport({ scale: 1 });
      const records = new Map();
      const fragment = document.createDocumentFragment();
      for (let number = 1; number <= session.pdf.numPages; number++) {
        const frame = document.createElement("figure");
        frame.className = "resume-sheet";
        frame.style.aspectRatio = size.width + " / " + size.height;
        const record = { number, frame };
        records.set(frame, record);
        session.records.push(record);
        fragment.append(frame);
      }
      session.pages.replaceChildren(fragment);
      session.status.hidden = true;
      session.intersection = new IntersectionObserver(entries => {
        for (const item of entries) {
          const record = records.get(item.target);
          if (item.isIntersecting) {
            session.visible.add(record);
            void this.render(session, record);
          } else if (session.visible.delete(record)) {
            this.release(record);
          }
        }
      }, { rootMargin: "450px 0px" });
      for (const record of session.records) session.intersection.observe(record.frame);
      session.resize = new ResizeObserver(() => {
        for (const record of session.visible) void this.render(session, record);
      });
      session.resize.observe(session.pages);
    } catch {
      if (this.session === session) session.status.textContent = "暂时无法预览这份 PDF。你可以下载原文件查看。";
    }
  }

  release(record) {
    record.job?.task?.cancel();
    record.job = null;
    record.frame.replaceChildren();
  }

  async render(session, record) {
    const width = record.frame.clientWidth;
    if (!width || record.job?.width === width) return;
    record.job?.task?.cancel();
    const job = { width };
    record.job = job;
    try {
      const page = await session.pdf.getPage(record.number);
      if (this.session !== session || record.job !== job) return;
      const original = page.getViewport({ scale: 1 });
      record.frame.style.aspectRatio = original.width + " / " + original.height;
      const density = Math.min(window.devicePixelRatio || 1, 2);
      const scale = Math.min(width * density / original.width, Math.sqrt(4500000 / (original.width * original.height)));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "简历第 " + record.number + " 页");
      job.task = page.render({ canvas, viewport });
      await job.task.promise;
      if (this.session === session && record.job === job) record.frame.replaceChildren(canvas);
    } catch {
      if (this.session === session && record.job === job) {
        session.status.hidden = false;
        session.status.textContent = "部分页面无法预览。你可以下载原文件查看。";
      }
    }
  }
}

customElements.define("resume-preview", ResumePreview);
