export async function readUploadForm(request, limit) {
  if (Number(request.headers.get("content-length")) > limit) return null;
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.startsWith("multipart/form-data;") || !request.body) throw new Error("Invalid upload format");
  const parts = [];
  let size = 0;
  const reader = request.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Response(new Blob(parts), { headers: { "Content-Type": contentType } }).formData();
}
