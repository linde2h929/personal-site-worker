export async function prepareCover(fields, file) {
  if (file.size > 5 * 1024 * 1024 || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    throw new Error("Invalid cover");
  }
  const image = await createImageBitmap(file);
  try {
    const width = Math.min(image.width, image.height * 1.6);
    const height = width / 1.6;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    for (const [name, limit] of [["cover", 1200], ["thumbnail", 480]]) {
      canvas.width = Math.max(1, Math.round(Math.min(width, limit)));
      canvas.height = Math.max(1, Math.round(canvas.width / 1.6));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, (image.width - width) / 2, (image.height - height) / 2,
        width, height, 0, 0, canvas.width, canvas.height);
      const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .85));
      if (jpeg?.type !== "image/jpeg") throw new Error("JPEG conversion failed");
      fields.set(name, jpeg, name + ".jpg");
    }
  } finally {
    image.close();
  }
}
