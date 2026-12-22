import { open } from 'node:fs/promises';
import { validateProviderMediaInput } from '../media/validate-media.ts';

const maxFile = 30 * 1024 * 1024;
const maxBatch = 50 * 1024 * 1024;

function imageUrl(value: string) {
  const url = URL.parse(value);
  if (!/^https:\/\//i.test(value) || !url || !url.hostname.includes('.') || url.username || url.password || url.hash ||
      /^(?:localhost|.*\.localhost|.*\.local|\[.*\]|\d+\.\d+\.\d+\.\d+)\.?$/i.test(url.hostname)) {
    throw new Error('Invalid image URL. Expected a public HTTPS URL.');
  }
  return url.href;
}

function decode(value: string) {
  if (!value || value.length > maxFile * 4 / 3 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error('Invalid or oversized base64 image.');
  }
  const buffer = Buffer.from(value, 'base64');
  if (buffer.toString('base64') !== value) throw new Error('Invalid base64 image.');
  return buffer;
}

async function checkedImage(buffer: Buffer, signal?: AbortSignal, expected?: string) {
  const header = buffer.toString('latin1', 0, 12);
  const format = header.startsWith('\x89PNG\r\n\x1a\n') ? 'png' : header.startsWith('\xff\xd8\xff') ? 'jpeg'
    : header.length === 12 && header.startsWith('RIFF') && header.endsWith('WEBP') ? 'webp' : undefined;
  if (!format || (expected && expected !== format)) throw new Error('Expected a PNG, JPEG or WebP image.');
  await validateProviderMediaInput(buffer, 'image', { signal });
  return { buffer, mimeType: 'image/' + format };
}

async function readSource(path: string, signal?: AbortSignal) {
  const file = await open(path, 'r').catch(() => { throw new Error('Cannot read source image.'); });
  try {
    const info = await file.stat();
    if (!info.isFile() || !info.size || info.size > maxFile) throw new Error('Invalid or oversized source image.');
    return await file.readFile({ signal });
  } finally {
    await file.close();
  }
}

export async function editInputs(refs: (string | Buffer)[], json: boolean, signal?: AbortSignal) {
  const images = [];
  let total = 0;
  for (const input of refs) {
    signal?.throwIfAborted();
    const value = typeof input === 'string' ? input.trim() : input;
    if (typeof value === 'string' && /^https?:/i.test(value)) {
      if (!json) throw new Error('Multipart image edits require image files.');
      images.push(imageUrl(value));
      continue;
    }
    const data = typeof value === 'string' && /^data:/i.test(value)
      ? /^data:image\/(png|jpeg|webp);base64,/i.exec(value) : undefined;
    if (data === null) throw new Error('Invalid source image data URL.');
    const bytes = Buffer.isBuffer(value) ? value : data ? decode(value.slice(data[0].length)) : await readSource(value, signal);
    total += bytes.length;
    if (bytes.length > maxFile || total > maxBatch) throw new Error('Image limit exceeded (30 MiB each, 50 MiB total).');
    images.push(await checkedImage(bytes, signal, data?.[1].toLowerCase()));
  }
  return images;
}

export function editBody(images: Awaited<ReturnType<typeof editInputs>>, json: boolean,
  fields: { model: string; prompt: string; size?: string; n?: number }) {
  if (json) {
    return JSON.stringify({ ...fields, images: images.map(image => ({
      image_url: typeof image === 'string' ? image : `data:${image.mimeType};base64,${image.buffer.toString('base64')}`,
    })) });
  }
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) form.set(key, String(value));
  }
  for (const [index, image] of images.entries()) {
    if (typeof image === 'string') throw new Error('Multipart image edits require image files.');
    const blob = new Blob([new Uint8Array(image.buffer)], { type: image.mimeType });
    form.append(images.length === 1 ? 'image' : 'image[]', blob, `image-${index + 1}.${image.mimeType.slice(6)}`);
  }
  return form;
}

async function readBounded(response: Response, limit: number) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`Compatible image edit failed (HTTP ${response.status}).`);
  }
  const parts = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('Oversized image response.');
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

export async function editResults(response: Response, signal: AbortSignal, download: (url: string, init: RequestInit) => Promise<Response>) {
  const body = await readBounded(response, maxBatch * 2);
  let data: unknown;
  try {
    data = JSON.parse(body.toString())?.data;
  } catch {
    throw new Error('Invalid image edit response.');
  }
  if (!Array.isArray(data) || !data.length) throw new Error('Compatible endpoint returned no images.');
  const outputs = [];
  let remaining = maxBatch;
  for (const entry of data.slice(0, 4)) {
    signal.throwIfAborted();
    const base64 = typeof entry?.b64_json === 'string' ? entry.b64_json.trim() : '';
    const bytes = base64 ? decode(base64)
      : typeof entry?.url === 'string' ? await readBounded(
        await download(imageUrl(entry.url.trim()), { redirect: 'error', signal }), Math.min(remaining, maxFile)) : undefined;
    if (!bytes || bytes.length > remaining) throw new Error('Invalid image edit result.');
    remaining -= bytes.length;
    outputs.push(await checkedImage(bytes, signal));
  }
  return outputs;
}
