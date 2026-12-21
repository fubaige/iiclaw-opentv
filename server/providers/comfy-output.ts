import path from 'node:path';

function inferMimeTypeFromFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return '';
}

// Custom nodes can return previews under video keys and MP4 files under gifs.
// Prefer recognizable signatures over labels, without requiring a particular codec.
function comfyOutputMime(buffer: Buffer, header: string | null, filename: string): string {
  if (!buffer.length) return '';
  if (buffer.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'image/png';
  if (buffer.toString('hex', 0, 3) === 'ffd8ff') return 'image/jpeg';
  if (/^GIF8[79]a$/.test(buffer.toString('latin1', 0, 6))) return 'image/gif';
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  const mime = header?.split(';')[0].trim().toLowerCase();
  const label = mime && mime !== 'application/octet-stream' ? mime : inferMimeTypeFromFilename(filename);
  // ISO BMFF also carries AVIF and HEIF. Only treat known movie brands as video.
  if (buffer.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buffer.toString('latin1', 8, 12);
    if (brand === 'qt  ') return 'video/quicktime';
    if (/^(isom|iso[2-9]|mp4[12]|avc1|M4V )$/.test(brand)) return label === 'video/quicktime' ? label : 'video/mp4';
  }
  if (buffer.toString('hex', 0, 4) === '1a45dfa3' && buffer.subarray(0, 128).includes('webm')) return 'video/webm';
  return label;
}

export function matchingComfyMime(buffer: Buffer, header: string | null, filename: string, image = false) {
  const mime = comfyOutputMime(buffer, header, filename);
  // Animated GIF is also a video output format in ComfyUI.
  if (mime === 'image/gif') return mime;
  return mime.startsWith(image ? 'image/' : 'video/') ? mime : undefined;
}
