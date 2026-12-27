// Resume interrupted transfers at the next compressed byte, keeping the gzip state.
function download(url, size, report) {
  let received = 0, retries = 0, reader;
  return new ReadableStream({
    async pull(controller) {
      for (;;) {
        let chunk;
        try {
          if (!reader) {
            const headers = received ? {Range: 'bytes=' + received + '-'} : {};
            const response = await fetch(url, {headers});
            if (response.status !== (received ? 206 : 200) || !response.body) {
              controller.error(new Error('Texture download failed.'));
              return;
            }
            reader = response.body.getReader();
          }
          chunk = await reader.read();
          if (chunk.done && received !== size) throw new Error('Incomplete texture download.');
        } catch (error) {
          if (retries >= 2 || received >= size) throw error;
          reader = null;
          await new Promise(resolve => setTimeout(resolve, 800 * 2 ** retries++));
          continue;
        }
        if (chunk.done) {
          controller.close();
        } else {
          received += chunk.value.byteLength;
          if (received > size) throw new Error('Unexpected texture size.');
          report(chunk.value.byteLength);
          controller.enqueue(chunk.value);
        }
        return;
      }
    },
    cancel() { return reader?.cancel(); }
  });
}

async function readPart(url, size, destination, report) {
  const reader = download(url, size, report)
    .pipeThrough(new DecompressionStream('gzip')).getReader();
  let offset = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    destination.set(value, offset);
    offset += value.length;
  }
  if (offset !== destination.length) throw new Error('Incomplete texture data.');
}

// Restore the original bit patterns before interpreting any float attributes.
function restore(buffer) {
  const header = new DataView(buffer);
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(8, true) !== buffer.byteLength) {
    throw new Error('Invalid GLB header.');
  }
  const length = header.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)));
  const widths = {SCALAR: 1, VEC2: 2, VEC3: 3};
  for (const attr of gltf.accessors) {
    const view = gltf.bufferViews[attr.bufferView];
    const offset = 28 + length + (view.byteOffset || 0) + (attr.byteOffset || 0);
    const width = widths[attr.type];
    const count = attr.count * width;
    if (!width || count * 4 !== view.byteLength) throw new Error('Invalid attribute size.');
    const bytes = new Uint8Array(buffer, offset, 4 * count).slice();
    const words = new Uint32Array(buffer, offset, count);
    for (let i = 0; i < count; ++i) {
      const code = bytes[i] | (bytes[i + count] << 8) | (bytes[i + 2 * count] << 16) | (bytes[i + 3 * count] << 24);
      const delta = (code >>> 1) ^ -(code & 1);
      words[i] = delta + (i < width ? 0 : words[i - width]);
    }
  }
}

self.onmessage = async ({data: {url, bytes, parts}}) => {
  try {
    const buffer = new ArrayBuffer(bytes);
    const step = Math.ceil(bytes / parts.length);
    const total = parts.reduce((a, b) => a + b, 0);
    let received = 0, progress = 0;
    function report(size) {
      received += size;
      const percent = Math.floor(100 * received / total);
      if (percent > progress) self.postMessage({progress: progress = percent});
    }
    await Promise.all(parts.map((size, i) => {
      const start = i * step;
      const destination = new Uint8Array(buffer, start, Math.min(step, bytes - start));
      return readPart(url + '.' + i + '.bin', size, destination, report);
    }));
    if (received !== total) throw new Error('Incomplete mesh download.');
    restore(buffer);
    self.postMessage(buffer, [buffer]);
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
